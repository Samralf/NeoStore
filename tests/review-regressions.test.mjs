import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Exercise the actual route code against SQLite with D1's atomic batch contract.
// Authentication is stubbed only for admin routes; customer cookies are real.
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'cloudflare:workers') return {url:'data:text/javascript,export const env = globalThis.testEnv;',shortCircuit:true};
  if (specifier.endsWith('/lib/auth')) return {url:"data:text/javascript,export async function isAuthenticated() { return true; } export const authVersion=()=>1,currentPasswordHash=()=>true,verifyPassword=p=>p==='owner-test';",shortCircuit:true};
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const candidate = new URL(specifier + '.ts', context.parentURL);
    if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
  }
  return nextResolve(specifier, context);
}});

const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys=ON');
let failPattern = null;
class Statement {
  constructor(sql, args = []) { this.sql = sql; this.args = args; }
  bind(...args) { return new Statement(this.sql,args); }
  check() { if (failPattern && this.sql.includes(failPattern)) throw new Error('Injected database failure'); }
  async first() { this.check(); return sqlite.prepare(this.sql).get(...this.args) || null; }
  async all() { this.check(); return {results:sqlite.prepare(this.sql).all(...this.args)}; }
  execute() { this.check(); const result=sqlite.prepare(this.sql).run(...this.args); return {meta:{changes:Number(result.changes)}}; }
  async run() { return this.execute(); }
}
const files = new Map();
globalThis.testEnv = {
  SESSION_SECRET:'local-test-secret-only',
  DB:{ prepare:sql=>new Statement(sql), async batch(statements) {
    sqlite.exec('BEGIN');
    try { const results=statements.map(statement=>statement.execute()); sqlite.exec('COMMIT'); return results; }
    catch(error) { sqlite.exec('ROLLBACK'); throw error; }
  }},
  FILES:{ async put(key,value) { files.set(key,value); }, async delete(key) { files.delete(key); } },
};
sqlite.exec(`
CREATE TABLE products(id INTEGER PRIMARY KEY,code TEXT,barcode TEXT,name_ar TEXT,variant TEXT,archived INTEGER DEFAULT 0,visible_on_website INTEGER DEFAULT 1,sale_price REAL DEFAULT 100,special_price REAL,purchase_price REAL DEFAULT 20,operating_cost REAL DEFAULT 0,stock_quantity INTEGER,reserved_quantity INTEGER,website_quantity INTEGER,updated_at TEXT);
CREATE TABLE inventory_batches(id INTEGER PRIMARY KEY,product_id INTEGER,batch_number TEXT,expiry_date TEXT,received_quantity INTEGER,remaining_quantity INTEGER,unit_cost REAL,received_at TEXT,FOREIGN KEY(product_id) REFERENCES products(id));
INSERT INTO products(id,code,name_ar,stock_quantity,reserved_quantity,website_quantity) VALUES(1,'P1','Coffee',20,4,16);
INSERT INTO inventory_batches(id,product_id,remaining_quantity) VALUES(1,1,20);
`);
const {setupOtp}=await import('../lib/otp.ts');
await setupOtp();
sqlite.exec("CREATE TABLE governorates(id INTEGER PRIMARY KEY); INSERT INTO customers(id,name,phone,created_at) VALUES(42,'Owner','01000000000','now'),(43,'Other','01111111111','now');");
sqlite.exec(readFileSync(new URL('./fixtures/production-orders.sql',import.meta.url),'utf8'));
const {setupOrders} = await import('../lib/orders.ts');
await setupOrders();
const orders = await import('../app/api/orders/route.ts');
const purchases = await import('../app/api/purchases/route.ts');
const sales = await import('../app/api/sales/route.ts');
const receipts = await import('../app/api/store/orders/receipt/route.ts');
const {customerCookie,verifiedPhoneCookie} = await import('../lib/customer-session.ts');
test('business backups retain SMS delivery records and omit verification content',async()=>{
  const {setupSmsGateway}=await import('../lib/sms-gateway.ts');
  const backup=await import('../app/api/backup/route.ts');
  await setupSmsGateway();
  sqlite.exec("INSERT INTO sms_outbox(phone,message,status,error,created_at) VALUES('01000000000','fixture-one-time-code','queued','example provider text','now')");
  const response=await backup.GET(new Request('https://local/api/backup'));
  const rows=(await response.json()).data.sms_outbox;
  assert.ok(rows.some(row=>row.phone==='01000000000'&&row.status==='queued'));
  assert.ok(rows.every(row=>row.message===''&&row.error===null));
});
const {cartQuantity,reconcileCart} = await import('../lib/store-cart.ts');
const request=(method,body)=>new Request('https://local/api/test',{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
test('payment settings keep a usable public method while Paymob is in test mode', async () => {
  const {paymentConfig,savePaymentConfig} = await import('../lib/payments.ts');
  const {PATCH} = await import('../app/api/payments/route.ts');
  const initial = await paymentConfig();
  try {
    await savePaymentConfig({...initial,cash:true,instapayImage:null});
    const save = values => PATCH(request('PATCH',values));
    assert.equal((await save({paymob:true})).status,400);
    assert.equal((await save({paymob:true,instapay:true})).status,400);
    assert.equal((await paymentConfig()).cash,true);
    await savePaymentConfig({...initial,instapayImage:'/api/store/image?key=payments/test.png'});
    assert.equal((await save({paymob:true,instapay:true})).status,200);
    assert.equal((await paymentConfig()).cash,false);
  } finally {
    await savePaymentConfig(initial);
  }
});
function seedOrder(id,status='shipped',customer=null) {
  sqlite.prepare(`INSERT INTO orders(id,order_number,customer_id,verified_phone,delivery_address,payment_method,status,subtotal,total,created_at,updated_at,source) VALUES(?,?,?,?,?,?,?,?,?,?,?,'website')`)
    .run(id,`NC-${id}`,customer,'01000000000','Cairo','instapay',status,200,200,'now','now');
  sqlite.prepare('INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price) VALUES(?,1,?,2,100)').run(id,'Coffee');
}

test('concurrent delivery consumes product and batch inventory only once',async()=>{
  seedOrder(1);
  const results=await Promise.all([1,2].map(()=>orders.PATCH(request('PATCH',{id:1,status:'delivered',paymentStatus:'paid'}))));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(sqlite.prepare('SELECT stock_quantity FROM products WHERE id=1').get().stock_quantity,18);
  assert.equal(sqlite.prepare('SELECT remaining_quantity FROM inventory_batches WHERE id=1').get().remaining_quantity,18);
});
test('concurrent cancellation releases the reservation once',async()=>{
  seedOrder(2,'new');
  const before=sqlite.prepare('SELECT website_quantity FROM products WHERE id=1').get().website_quantity;
  const results=await Promise.all([1,2].map(()=>orders.PATCH(request('PATCH',{id:2,status:'cancelled',paymentStatus:'unpaid'}))));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(sqlite.prepare('SELECT website_quantity FROM products WHERE id=1').get().website_quantity,before+2);
});
test('failed purchase rolls back its header and can be retried with the same invoice number',async()=>{
  await purchases.POST(request('POST',{type:'supplier',name:'Test supplier'}));
  const body={invoiceNumber:'TEST-1',supplierId:1,purchasedAt:'2026-11-09',lines:[{productId:1,quantity:3,purchasePrice:20}]};
  const before=sqlite.prepare('SELECT stock_quantity FROM products WHERE id=1').get().stock_quantity;
  failPattern='INSERT INTO purchase_items';
  assert.equal((await purchases.POST(request('POST',body))).status,409);
  failPattern=null;
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM purchases').get().n,0);
  assert.equal(sqlite.prepare('SELECT stock_quantity FROM products WHERE id=1').get().stock_quantity,before);
  assert.equal((await purchases.POST(request('POST',body))).status,200);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM purchase_items').get().n,1);
  assert.equal(sqlite.prepare('SELECT stock_quantity FROM products WHERE id=1').get().stock_quantity,before,'drafts do not alter stock');
  const invoice=sqlite.prepare("SELECT id,revision FROM purchases WHERE invoice_number='TEST-1'").get();
  const results=await Promise.all([1,2].map(()=>purchases.PATCH(request('PATCH',{action:'post',...invoice}))));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(sqlite.prepare('SELECT stock_quantity FROM products WHERE id=1').get().stock_quantity,before+3);
});
test('failed POS sale leaves neither a paid invoice nor stock changes',async()=>{
  const before=sqlite.prepare('SELECT stock_quantity FROM products WHERE id=1').get().stock_quantity;
  failPattern='INSERT INTO order_items';
  assert.equal((await sales.POST(request('POST',{items:[{id:1,quantity:1}]}))).status,409);
  failPattern=null;
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM orders WHERE source='store'").get().n,0);
  assert.equal(sqlite.prepare('SELECT stock_quantity FROM products WHERE id=1').get().stock_quantity,before);
  assert.equal((await sales.POST(request('POST',{items:[{id:1,quantity:1}]}))).status,200);
});
async function receiptRequest(id,cookie) {
  const form=new FormData(); form.set('orderNumber',`NC-${id}`);
  form.set('receipt',new File(['test image'],'receipt.png',{type:'image/png'}));
  return new Request('https://local/api/store/orders/receipt',{method:'POST',headers:{cookie},body:form});
}
test('signed-in owner can upload without an OTP cookie; another customer cannot',async()=>{
  seedOrder(103,'awaiting_payment',42);
  const other=`neo_customer=${await customerCookie(43)}`;
  assert.equal((await receipts.POST(await receiptRequest(103,other))).status,404);
  const owner=`neo_customer=${await customerCookie(42)}`;
  assert.equal((await receipts.POST(await receiptRequest(103,owner))).status,200);
  assert.equal(sqlite.prepare('SELECT payment_status FROM orders WHERE id=103').get().payment_status,'proof_uploaded');
});
test('guest receipt still requires the verified matching phone',async()=>{
  seedOrder(4,'awaiting_payment');
  assert.equal((await receipts.POST(await receiptRequest(4,''))).status,401);
  assert.equal((await receipts.POST(await receiptRequest(4,`neo_verified_phone=${await verifiedPhoneCookie('01111111111')}`))).status,404);
  assert.equal((await receipts.POST(await receiptRequest(4,`neo_verified_phone=${await verifiedPhoneCookie('01000000000')}`))).status,200);
});
test('two concurrent receipt uploads save one proof and remove the losing upload',async()=>{
  seedOrder(5,'awaiting_payment',42);
  const owner=`neo_customer=${await customerCookie(42)}`,before=files.size;
  const requests=await Promise.all([1,2].map(()=>receiptRequest(5,owner)));
  const results=await Promise.all(requests.map(r=>receipts.POST(r)));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(files.size,before+1);
});
test('cart preserves saved items before a successful load and caps quantity at 50',()=>{
  const cart={1:3};
  assert.deepEqual(reconcileCart(cart,[],false),cart);
  assert.deepEqual(reconcileCart(cart,[],true),{});
  assert.equal(cartQuantity(51,100),50);
  assert.equal(cartQuantity(5,2),2);
  assert.deepEqual(reconcileCart({1:80},[{id:1,available:100}],true),{1:50});
});
test('Google checkout skips OTP and preserves the free-shipping amount; guests still need OTP',async()=>{
  const {setupOtp}=await import('../lib/otp.ts');
  const {setupGoogleAuth}=await import('../lib/google-auth.ts');
  const {shippingConfig}=await import('../lib/shipping.ts');
  await setupOtp(); await setupGoogleAuth(); await shippingConfig();
  sqlite.exec("INSERT INTO customers(id,name,phone,email,created_at) VALUES(900,'Google customer','','test@example.com','now')");
  sqlite.exec("INSERT INTO google_accounts VALUES('test-subject',900,'test@example.com','Google customer','now','now')");
  sqlite.prepare("INSERT OR REPLACE INTO settings VALUES('shipping_config',?,'now')").run(JSON.stringify({freeShipping:true,prices:{Cairo:65},enabled:{Cairo:true}}));
  const storeOrders=await import('../app/api/store/orders/route.ts');
  const body={name:'Recipient',phone:'01000000000',governorate:'Cairo',address:'Delivery address',paymentMethod:'cash',items:[{id:1,quantity:1}]};
  const submit=async(cookie)=>storeOrders.POST(new Request('https://local/api/store/orders',{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)}));
  assert.equal((await submit('')).status,401);
  assert.equal((await submit('neo_customer=900.forged.invalid')).status,401);
  const response=await submit(`neo_customer=${await customerCookie(900)}`);
  assert.equal(response.status,200);
  const result=await response.json();
  assert.match(result.orderNumber,/^NC-\d{6}-[A-F0-9]{6}$/);
  const order=sqlite.prepare('SELECT * FROM orders WHERE order_number=?').get(result.orderNumber);
  assert.equal(order.source,'website');
  assert.equal(order.customer_id,900);
  assert.equal(order.original_shipping,65);
  assert.equal(order.charged_shipping,0);
  assert.equal(order.total,order.subtotal);
  assert.equal(order.delivery_phone,body.phone);
  assert.equal(JSON.parse(order.customer_input_json).address,body.address);
  sqlite.prepare('UPDATE customers SET name=?,phone=?,email=? WHERE id=900').run('Changed profile','+201222222222','changed@example.com');
  const savedDetail=await (await orders.GET(new Request(`https://local/api/orders?id=${order.id}`))).json();
  assert.equal(savedDetail.order.customer_name,'Recipient');
  assert.equal(savedDetail.order.delivery_phone,'01000000000');
  assert.equal(savedDetail.order.customer_email,'test@example.com');
  const shipping=await import('../app/api/store/shipping/route.ts');
  const quote=await (await shipping.GET()).json();
  assert.deepEqual(quote.governorates[0],{nameEn:'Cairo',nameAr:'القاهرة',price:0,originalPrice:65});
  sqlite.exec("INSERT INTO customers(id,name,phone,email,created_at) VALUES(901,'Existing customer','+201111111111','','now')");
  const existing=await submit(`neo_customer=${await customerCookie(901)}`);
  assert.equal(existing.status,200,'existing signed-in customers do not need another OTP');
  assert.equal(sqlite.prepare('SELECT phone FROM customers WHERE id=901').get().phone,'+201111111111','delivery contact does not overwrite the account login number');
  assert.equal((await submit(`neo_customer=${await customerCookie(999999)}`)).status,401,'a removed customer has no checkout access');
});

test('the tester can pay the server cart total through hosted sandbox checkout without a stock reservation',async(t)=>{
  const {savePaymobConfig}=await import('../lib/paymob.ts');
  const {savePaymentConfig}=await import('../lib/payments.ts');
  const storeOrders=await import('../app/api/store/orders/route.ts');
  const methods=await import('../app/api/store/payments/route.ts');
  globalThis.testEnv.PAYMOB_TEST_CUSTOMER_ID='900';
  globalThis.testEnv.PUBLIC_SITE_URL='https://local';
  await savePaymobConfig({mode:'test',publicKey:'pk_test_example',secretKey:'sk_test_example',hmacSecret:'example',integrationIds:[4870529,6049320]});
  await savePaymentConfig({cash:true,paymob:true,instapay:false,paymobConfigured:false,instapayImage:null});
  const checkoutKey=crypto.randomUUID();
  const requestFor=async(id,method='GET')=>new Request('https://local/api/store/'+(method==='GET'?'payments':'orders'),{
    method,headers:{origin:'https://local',cookie:'neo_customer='+await customerCookie(id)},
    ...(method==='POST'?{body:JSON.stringify({checkoutKey,paymentMethod:'paymob',name:'Tester',phone:'01000000000',governorate:'Cairo',address:'Test address',items:[{id:1,quantity:1}],total:1})}:{}),
  });
  const snapshot=()=>sqlite.prepare('SELECT (SELECT COUNT(*) FROM orders) AS orders,reserved_quantity,website_quantity FROM products WHERE id=1').get();
  const before=snapshot();
  for(const [id,allowed] of [[901,false],[900,true]]){
    const response=await methods.GET(await requestFor(id));
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.equal((await response.json()).methods.find(m=>m.id==='paymob').configured,allowed);
  }
  assert.equal((await storeOrders.POST(await requestFor(901,'POST'))).status,503);
  const amount=sqlite.prepare('SELECT subtotal FROM orders WHERE customer_id=900 LIMIT 1').get().subtotal;
  const provider=t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://accept.paymob.com/v1/intention/');
    assert.equal(JSON.parse(options.body).amount,Math.round(amount*100));
    return Response.json({id:'shop-test',intention_order_id:719,client_secret:'example-client-secret'});
  });
  const post=async()=>storeOrders.POST(await requestFor(900,'POST'));
  const results=await Promise.all([post(),post()]);
  const [first,second]=await Promise.all(results.map(r=>r.json()));
  assert.equal(first.testPayment,true);
  assert.equal(first.attempt,second.attempt);
  assert.equal(provider.mock.callCount(),1);
  assert.equal(sqlite.prepare('SELECT state FROM paymob_attempts WHERE id=?').get(first.attempt).state,'ready');
  assert.deepEqual(snapshot(),before);
});

test('password login works by email and verified mobile, protects changes, and limits attempts',async()=>{
  const auth=await import('../app/api/store/auth/password/route.ts');
  sqlite.exec("INSERT INTO customer_accounts(customer_id,phone,phone_verified_at,created_at) VALUES(901,'+201111111111','now','now')");
  const cookie=`neo_customer=${await customerCookie(901)}`;
  const call=(method,body,session='',origin='https://local')=>new Request('https://local/api/store/auth/password',{method,headers:{'content-type':'application/json',cookie:session,origin,'cf-connecting-ip':'192.0.2.9'},body:JSON.stringify(body)});
  const password='Example test password 2026!';
  assert.equal((await auth.PUT(call('PUT',{email:'person@example.com',password}))).status,401);
  assert.equal((await auth.PUT(call('PUT',{email:'person@example.com',password:'short'},cookie))).status,400);
  assert.equal((await auth.PUT(call('PUT',{email:'Person@Example.com',password},cookie))).status,200);
  const stored=sqlite.prepare('SELECT * FROM customer_passwords WHERE customer_id=901').get();
  assert.notEqual(stored.password_hash,password);
  assert.equal(stored.login_email,'person@example.com');
  assert.equal((await auth.POST(call('POST',{identifier:'person@example.com',password:'wrong'}))).status,401);
  for(const identifier of ['PERSON@example.com','01111111111']) {
    const response=await auth.POST(call('POST',{identifier,password}));
    assert.equal(response.status,200);
    assert.match(response.headers.get('set-cookie'),/neo_customer=.*HttpOnly/);
    const data=await response.json();assert.equal(data.user.id,901);assert.equal(data.password_hash,undefined);
  }
  assert.equal((await auth.PUT(call('PUT',{email:'person@example.com',password:'Changed password 2026!'},cookie))).status,403);
  assert.equal((await auth.POST(call('POST',{identifier:'person@example.com',password},'', 'https://evil.example'))).status,403);
  assert.equal((await auth.PUT(call('PUT',{email:'person@example.com',password},`neo_customer=${await customerCookie(900)}`))).status,409);
  for(let i=0;i<10;i++) assert.equal((await auth.POST(call('POST',{identifier:'unknown@example.com',password:'wrong'}))).status,401);
  assert.equal((await auth.POST(call('POST',{identifier:'unknown@example.com',password:'wrong'}))).status,429);
});

test('Google callback does not link accounts by a user-editable email',async()=>{
  const callback=await import('../app/api/store/auth/google/callback/route.ts');
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async(url)=>Response.json(String(url).includes('/token')?{access_token:'test-token'}:{sub:'new-google-sub',email:'person@example.com',email_verified:true,name:'Google owner'});
  try {
    const response=await callback.GET(new Request('https://local/api/store/auth/google/callback?state=test-state&code=test-code',{headers:{cookie:'neo_google_state=test-state'}}));
    assert.equal(response.status,302);
    assert.equal(response.headers.get('location'),'https://local/');
    const linked=sqlite.prepare('SELECT customer_id FROM google_accounts WHERE google_sub=?').get('new-google-sub');
    assert.ok(linked);assert.notEqual(linked.customer_id,901);
  }finally{globalThis.fetch=originalFetch;}
});

test('purchase drafts edit without stock changes; posting locks them and deletion reverses safely',async()=>{
  sqlite.exec("INSERT INTO products(id,code,name_ar,stock_quantity,reserved_quantity,website_quantity,purchase_price,operating_cost) VALUES(50,'P50','Purchase test',0,0,0,7,2)");
  let body={invoiceNumber:'LIFECYCLE',supplierId:1,purchasedAt:'2026-11-09',lines:[{productId:50,quantity:4,purchasePrice:10,operatingCost:1,websiteQuantity:4}]};
  assert.equal((await purchases.POST(request('POST',body))).status,200);
  let header=sqlite.prepare("SELECT * FROM purchases WHERE invoice_number='LIFECYCLE'").get();
  const id=header.id;
  body={...body,lines:[{...body.lines[0],quantity:6,websiteQuantity:6}]};
  assert.equal((await purchases.PATCH(request('PATCH',{...body,type:'purchase',id,revision:0}))).status,200);
  assert.equal((await purchases.PATCH(request('PATCH',{...body,type:'purchase',id,revision:0}))).status,409);
  assert.equal(sqlite.prepare('SELECT stock_quantity FROM products WHERE id=50').get().stock_quantity,0);
  let supplier=await (await purchases.GET(new Request('https://local/api/purchases?supplierId=1'))).json();
  const totalBefore=supplier.supplier.total_purchases;
  assert.equal(totalBefore,60,'draft invoices excluded from supplier totals');
  failPattern='INSERT INTO inventory_batches';
  assert.equal((await purchases.PATCH(request('PATCH',{action:'post',id,revision:1}))).status,409);
  failPattern=null;
  header=sqlite.prepare('SELECT * FROM purchases WHERE id=?').get(id);
  assert.equal(header.status,'draft');assert.equal(header.revision,1);
  assert.equal(sqlite.prepare('SELECT stock_quantity FROM products WHERE id=50').get().stock_quantity,0);
  assert.equal((await purchases.PATCH(request('PATCH',{action:'post',id,revision:1}))).status,200);
  assert.equal((await purchases.PATCH(request('PATCH',{...body,type:'purchase',id,revision:2}))).status,409);
  assert.equal((await purchases.PATCH(request('PATCH',{action:'post',id,revision:2}))).status,409);
  supplier=await (await purchases.GET(new Request('https://local/api/purchases?supplierId=1'))).json();
  assert.equal(supplier.supplier.total_purchases,totalBefore+66);
  const remove=()=>purchases.DELETE(new Request(`https://local/api/purchases?id=${id}&revision=2`,{method:'DELETE'}));
  sqlite.exec('UPDATE products SET reserved_quantity=1 WHERE id=50');
  assert.equal((await remove()).status,409);
  assert.equal(sqlite.prepare('SELECT remaining_quantity FROM inventory_batches WHERE product_id=50').get().remaining_quantity,6);
  assert.equal(sqlite.prepare('SELECT revision FROM purchases WHERE id=?').get(id).revision,2);
  sqlite.exec('UPDATE products SET reserved_quantity=0 WHERE id=50; UPDATE inventory_batches SET remaining_quantity=5 WHERE product_id=50');
  assert.equal((await remove()).status,409);
  sqlite.exec('UPDATE inventory_batches SET remaining_quantity=6 WHERE product_id=50');
  const results=await Promise.all([remove(),remove()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM purchases WHERE id=?').get(id).n,0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM inventory_batches WHERE product_id=50').get().n,0);
  const product=sqlite.prepare('SELECT * FROM products WHERE id=50').get();
  assert.equal(product.stock_quantity,0);assert.equal(product.website_quantity,0);assert.equal(product.purchase_price,7);assert.equal(product.operating_cost,2);
});

test('deleting posted invoices out of order keeps cost history correct, including concurrent deletes',async()=>{
  for(const concurrent of [false,true]) {
    const productId=concurrent?61:60;
    sqlite.prepare('INSERT INTO products(id,code,name_ar,stock_quantity,reserved_quantity,website_quantity,purchase_price,operating_cost) VALUES(?,?,?,0,0,0,7,2)').run(productId,`P${productId}`,'Cost history');
    const invoices=[];
    for(const [index,cost] of [10,20].entries()) {
      const invoiceNumber=`COST-${productId}-${index}`;
      assert.equal((await purchases.POST(request('POST',{invoiceNumber,supplierId:1,purchasedAt:'2026-11-10',lines:[{productId,quantity:2,purchasePrice:cost,operatingCost:1,websiteQuantity:2}]}))).status,200);
      const header=sqlite.prepare('SELECT id,revision FROM purchases WHERE invoice_number=?').get(invoiceNumber);
      assert.equal((await purchases.PATCH(request('PATCH',{action:'post',...header}))).status,200);
      invoices.push(header.id);
    }
    const remove=id=>purchases.DELETE(new Request(`https://local/api/purchases?id=${id}&revision=1`,{method:'DELETE'}));
    if(concurrent) assert.deepEqual((await Promise.all(invoices.map(remove))).map(r=>r.status),[200,200]);
    else {
      assert.equal((await remove(invoices[0])).status,200);
      assert.equal(sqlite.prepare('SELECT purchase_price FROM products WHERE id=?').get(productId).purchase_price,20);
      assert.equal((await remove(invoices[1])).status,200);
    }
    const product=sqlite.prepare('SELECT * FROM products WHERE id=?').get(productId);
    assert.equal(product.purchase_price,7);assert.equal(product.operating_cost,2);
    assert.equal(product.last_purchase_item_id,null);assert.equal(product.stock_quantity,0);
  }
});

test('awaiting delivery preserves inventory and row status changes preserve payment status',async()=>{
  seedOrder(300,'shipped');
  sqlite.exec("UPDATE products SET reserved_quantity=reserved_quantity+2 WHERE id=1; UPDATE orders SET payment_status='paid' WHERE id=300");
  const before=sqlite.prepare('SELECT stock_quantity FROM products WHERE id=1').get().stock_quantity;
  assert.equal((await orders.PATCH(request('PATCH',{id:300,status:'awaiting_delivery'}))).status,200);
  assert.equal(sqlite.prepare('SELECT stock_quantity FROM products WHERE id=1').get().stock_quantity,before);
  assert.equal(sqlite.prepare('SELECT payment_status FROM orders WHERE id=300').get().payment_status,'paid');
  assert.equal((await orders.PATCH(request('PATCH',{id:300,status:'delivered'}))).status,200);
  assert.equal(sqlite.prepare('SELECT stock_quantity FROM products WHERE id=1').get().stock_quantity,before-2);
  assert.equal((await orders.PATCH(request('PATCH',{id:300,status:'new'}))).status,409);
});

test('catalog failures return an uncacheable error rather than an empty successful catalog',async()=>{
  const catalog=await import('../app/api/store/products/route.ts');
  failPattern='FROM products';
  const response=await catalog.GET();
  failPattern=null;
  assert.equal(response.status,503);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.ok((await response.json()).error);
});

test('customer codes retain order snapshots and isolate guests from accounts with the same contact number',async()=>{
  const customers = await import('../app/api/customers/route.ts');
  const get = async params => (await customers.GET(new Request('https://local/api/customers'+params))).json();
  await get('');
  // Registered after installation, with the same phone as earlier guest orders.
  sqlite.exec("INSERT INTO customers(id,name,phone,email,created_at) VALUES(4001,'Test customer','01000000000','history@example.test','2026-12-01')");
  seedOrder(9100,'new',4001);
  seedOrder(9101,'shipped',4001);
  seedOrder(9102,'new');
  sqlite.exec("UPDATE orders SET created_at='2026-12-01T12:00:00Z' WHERE id=9100; UPDATE orders SET created_at='2026-12-02T12:00:00Z',subtotal=200,discount=10,charged_shipping=25,total=215 WHERE id=9101");
  const code = 'NC-C-004001';
  const history = await get('?code='+code);
  assert.equal(history.customer.email,'history@example.test');
  assert.deepEqual(history.orders.map(o=>o.id),[9101,9100]);
  assert.equal(history.orders[0].created_at,'2026-12-02T12:00:00Z');
  assert.equal(history.orders[0].total,215);
  assert.deepEqual(history.orders[0].items,[{product_id:1,product_name:'Coffee',quantity:2,unit_price:100}]);
  sqlite.exec("UPDATE customers SET phone='01122222222',email='updated@example.test' WHERE id=4001");
  assert.equal((await get('?id=4001')).customer.customer_code,code);
  assert.equal((await get('?code=NC-C-000042')).customer.id,42);
  const guestCode = sqlite.prepare('SELECT customer_code FROM crm_customer_orders WHERE order_id=9102').get().customer_code;
  const guests = await get('?code='+guestCode);
  assert.ok(guests.orders.some(o=>o.id===9102));
  assert.ok(guests.orders.some(o=>o.id===1)); // predates the registry
  assert.ok(guests.orders.every(o=>o.id!==9100 && o.id!==9101));
  const orderResponse=await orders.GET(new Request('https://local/api/orders?id=9100'));
  assert.equal((await orderResponse.json()).order.customer_code,code);
});

test('Geidea settings, hosted sessions, signed receipts and atomic stock release',async(t)=>{
  const {createHmac}=await import('node:crypto');
  const config=await import('../app/api/geidea/config/route.ts');
  const methods=await import('../app/api/store/payments/route.ts');
  const store=await import('../app/api/store/orders/route.ts');
  const payments=await import('../app/api/payments/route.ts');
  const webhook=await import('../app/api/geidea/webhook/route.ts');
  const status=await import('../app/api/geidea/status/route.ts');
  const {expireAttempts}=await import('../lib/geidea-attempts.ts');
  const origin='https://local';
  testEnv.PUBLIC_SITE_URL=origin;
  const cookie='neo_customer='+await customerCookie(42);
  const post=body=>new Request(origin+'/api/test',{method:'POST',headers:{origin,cookie},body:JSON.stringify(body)});
  const enabled=async()=> (await (await methods.GET(new Request(origin))).json()).methods.some(m=>m.id==='geidea');
  const toggle=geidea=>payments.PATCH(post({cash:true,geidea}));
  const checkout=(checkoutKey=crypto.randomUUID())=>store.POST(post({checkoutKey,language:'ar',paymentMethod:'geidea',
    name:'Sample',phone:'01000000000',governorate:'Cairo',address:'Sample address',items:[{id:1,quantity:1}],total:1}));
  const get=async ref=> (await status.GET(new Request(origin+'/api/geidea/status?success=true&ref='+ref))).json();
  const snapshot=()=>sqlite.prepare('SELECT (SELECT COUNT(*) FROM orders) AS cnt,reserved_quantity,website_quantity FROM products WHERE id=1').get();
  const stock=()=>snapshot().reserved_quantity;
  sqlite.exec("UPDATE products SET archived=0,visible_on_website=1,website_quantity=10,stock_quantity=20,reserved_quantity=0 WHERE id=1");
  const baseline=snapshot();
  assert.equal(await enabled(),false);
  assert.equal((await toggle(true)).status,400);
  const profile={password:'owner-test',publicKey:crypto.randomUUID(),apiPassword:crypto.randomUUID(),mode:'test',action:'save'};
  const live={...profile,mode:'live',publicKey:crypto.randomUUID(),apiPassword:crypto.randomUUID()};
  assert.equal((await config.POST(post({...profile,password:'wrong'}))).status,403);
  assert.equal((await config.POST(post(profile))).status,200);
  assert.equal((await toggle(true)).status,400);
  let calls=0,unavailable=false,session;
  const sign=(account,message)=>createHmac('sha256',account.apiPassword).update(message).digest('base64');
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls++;
    assert.equal(url,'https://api.merchant.geidea.net/payment-intent/api/v2/direct/session');
    const data=JSON.parse(opts.body);
    const account=calls===1?profile:live;
    assert.equal(opts.headers.authorization,'Basic '+btoa(account.publicKey+':'+account.apiPassword));
    assert.equal(data.paymentOperation,'Pay');
    assert.equal(data.cardOnFile,false);
    assert.equal(data.callbackUrl,origin+'/api/geidea/webhook');
    assert.equal(data.returnUrl,origin+'/payment/geidea?ref='+data.merchantReferenceId);
    assert.equal(data.signature,sign(account,account.publicKey+data.amount.toFixed(2)+'EGP'+data.merchantReferenceId+data.timestamp));
    if(unavailable)return Response.json({error:'provider-error'},{status:403});
    session=data;
    return Response.json({responseCode:'000',detailedResponseCode:'000',session:{id:crypto.randomUUID(),amount:data.amount,currency:'EGP'}});
  });
  const notify=async (account,ref,amount,orderId,state='Success',extra={})=>{
    const timeStamp='2026/12/20 12:00:00';
    const signature=sign(account,account.publicKey+amount.toFixed(2)+'EGP'+orderId+state+ref+timeStamp);
    return webhook.POST(post({order:{orderId,status:state,amount,currency:'EGP',merchantReferenceId:ref},
      timeStamp,signature,responseCode:'000',detailedResponseCode:'000',responseMessage:'Success',
      detailedResponseMessage:'The operation was successful',...extra}));
  };
  const {reference:testRef}=await (await config.POST(post({action:'test'}))).json();
  const testSummary=async()=> (await (await config.GET(new Request(origin))).json()).test.lastTest;
  assert.equal((await testSummary()).state,'pending');
  assert.equal(session.amount,10);
  assert.equal((await notify(profile,testRef,10,crypto.randomUUID())).status,200);
  assert.equal((await get(testRef)).state,'paid');
  assert.equal((await testSummary()).state,'paid');
  assert.deepEqual(Object.keys(await testSummary()).sort(),['state','updatedAt']);
  assert.equal((await config.POST(post({...profile,apiPassword:crypto.randomUUID()}))).status,200);
  assert.equal(await testSummary(),null);
  assert.deepEqual(snapshot(),baseline);
  assert.equal((await config.POST(post(live))).status,200);
  const metadata=await (await config.GET(new Request(origin))).text();
  assert.ok(!metadata.includes(live.publicKey)&&!metadata.includes(live.apiPassword));
  assert.ok(!sqlite.prepare("SELECT value FROM settings WHERE key='geidea_live'").get().value.includes(live.apiPassword));
  assert.equal(await enabled(),false);
  assert.equal((await checkout()).status,400);
  assert.equal((await toggle(true)).status,200);
  assert.equal(await enabled(),true);
  unavailable=true;
  assert.equal((await checkout()).status,502);
  unavailable=false;
  assert.deepEqual(snapshot(),baseline);
  const key=crypto.randomUUID();
  const sale=await (await checkout(key)).json();
  assert.ok(sale.geidea,JSON.stringify(sale));
  assert.equal(new URL(sale.checkout).origin,'https://www.merchant.geidea.net');
  assert.equal(sale.total,session.amount);
  assert.ok(sale.total>1);
  assert.equal((await (await checkout(key)).json()).reference,sale.reference);
  assert.equal(calls,3);
  assert.equal(stock(),1);
  const order=()=>sqlite.prepare('SELECT * FROM orders WHERE order_number=?').get(sale.orderNumber);
  assert.equal(order().status,'awaiting_payment');
  assert.equal((await orders.PATCH(request('PATCH',{id:order().id,status:'new',paymentStatus:'paid'}))).status,409);
  const id=crypto.randomUUID(),args=[live,sale.reference,sale.total,id];
  assert.equal((await notify(...args,'Success',{signature:'invalid'})).status,403);
  assert.equal((await notify(...args,'Success',{responseCode:'099'})).status,403);
  assert.equal((await notify(live,sale.reference,sale.total+1,id)).status,403);
  assert.equal((await get(sale.reference)).state,'pending');
  await toggle(false);
  assert.equal(await enabled(),false);
  assert.equal((await notify(...args)).status,200);
  await notify(...args);
  await notify(...args,'Failed');
  assert.equal(order().status,'new');
  assert.equal(order().payment_status,'paid');
  assert.equal(stock(),1);
  await toggle(true);
  const second=await (await checkout()).json(),secondId=crypto.randomUUID();
  assert.equal(stock(),2);
  const reject=()=>notify(live,second.reference,second.total,secondId,'Failed');
  failPattern='reserved_quantity=MAX(0,reserved_quantity-held.qty)';
  try{await assert.rejects(reject,/Injected/)}finally{failPattern=null}
  assert.equal((await get(second.reference)).state,'pending');
  await reject();await reject();
  assert.equal(stock(),1);
  assert.equal(snapshot().website_quantity,9);
  assert.equal((await get(second.reference)).state,'failed');
  const third=await (await checkout()).json();
  sqlite.prepare('UPDATE geidea_attempts SET expires=0 WHERE reference=?').run(third.reference);
  await expireAttempts();await expireAttempts();
  assert.equal((await get(third.reference)).state,'expired');
  assert.equal(stock(),1);
  await notify(live,third.reference,third.total,crypto.randomUUID());
  assert.equal((await get(third.reference)).state,'review');
  assert.equal(stock(),1);
  await toggle(false);
});
