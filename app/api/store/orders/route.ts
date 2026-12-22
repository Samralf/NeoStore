import { env } from "cloudflare:workers";
import { customerId, verifiedPhone } from "../../../../lib/customer-session";
import { setupOrders } from "../../../../lib/orders";
import { shippingConfig, governorates } from "../../../../lib/shipping";
import { paymentConfig } from "../../../../lib/payments";
import { credentials,createSession,uuid } from "../../../../lib/geidea";
import { expireAttempts,insertAttempt,replayCheckout } from "../../../../lib/geidea-attempts";
import { createPaymobAttempt, originAllowed, reply, shopTestConfig } from "../../../../lib/paymob";
import { consumeRateLimit } from "../../../../lib/security";
import {
  effectivePrice,
  setupSpecialPrice,
} from "../../../../lib/product-pricing";
import { setupCategories } from "../../../../lib/categories";
import { normalizePhone } from "../../../../lib/otp";
import {emailReady,sendEmail,validEmail} from '../../../../lib/transactional-email';
import {setupCustomerPasswords} from '../../../../lib/customer-password';
import {setupGoogleAuth} from '../../../../lib/google-auth';
import {setupCustomerHistory} from '../../../../lib/customer-history';
type Line = { id: number; quantity: number };
type Product = {
  id: number;
  name_ar: string;
  sale_price: number;
  special_price: number | null;
  purchase_price: number;
  operating_cost: number;
  stock_quantity: number;
  reserved_quantity: number;
  website_quantity: number;
};
export async function GET(r: Request) {
  await setupOrders();
  const id = await customerId(r);
  if (!id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const orderId = Number(new URL(r.url).searchParams.get("id") || 0);
  if (orderId) {
    const order = await env.DB.prepare(
      `SELECT id,order_number,status,payment_method,payment_status,subtotal,discount,charged_shipping,total,governorate_name,delivery_address,created_at
       FROM orders WHERE id=? AND customer_id=?`,
    )
      .bind(orderId, id)
      .first();
    if (!order)
      return Response.json({ error: "Order not found" }, { status: 404 });
    const items = await env.DB.prepare(
      "SELECT product_name,quantity,unit_price FROM order_items WHERE order_id=? ORDER BY id",
    )
      .bind(orderId)
      .all();
    return Response.json({ order, items: items.results });
  }
  const rows = await env.DB.prepare(
    "SELECT id,order_number,status,payment_method,payment_status,subtotal,discount,charged_shipping,total,governorate_name,created_at FROM orders WHERE customer_id=? ORDER BY id DESC",
  )
    .bind(id)
    .all();
  return Response.json(rows.results);
}
export async function POST(r: Request) {
  await setupOrders();
  await setupSpecialPrice();
  await setupCategories();
  await setupCustomerPasswords();
  await setupGoogleAuth();
  const customer = await customerId(r), verified = await verifiedPhone(r);
  const customerRow=customer?await env.DB.prepare("SELECT c.phone,COALESCE(NULLIF(c.email,''),p.login_email,g.email) email FROM customers c LEFT JOIN customer_passwords p ON p.customer_id=c.id LEFT JOIN google_accounts g ON g.customer_id=c.id WHERE c.id=?").bind(customer).first<{phone:string;email:string}>():null;
  if (!verified && !customerRow)
    return Response.json(
      { error: "OTP verification is required for this order" },
      { status: 401 },
    );
  const b = await r.json<{
      name?: string;
      phone?: string;
      governorate?: string;
      address?: string;
      paymentMethod?: string;
      checkoutKey?: string;
      language?: string;
      items?: Line[];
    }>(),
    phone=customerRow?normalizePhone(b.phone||customerRow.phone||""):verified,
    rawLines = (b.items || []).filter(
      (x) =>
        Number.isInteger(x.id) &&
        Number.isInteger(x.quantity) &&
        x.quantity > 0 &&
        x.quantity <= 50,
    ),
    lines = Array.from(
      rawLines.reduce((items, line) => {
        items.set(line.id, (items.get(line.id) || 0) + line.quantity);
        return items;
      }, new Map<number, number>()),
      ([id, quantity]) => ({ id, quantity }),
    );
  if(!phone)return Response.json({error:"Enter a valid Egyptian mobile number for delivery"},{status:400});
  const recipient=validEmail(customerRow?.email||'');
  if(emailReady()&&!recipient)return Response.json({error:'Verify your email before placing an order'},{status:400});
  if (!lines.length)
    return Response.json({ error: "Cart is empty" }, { status: 400 });
  if (lines.some((line) => line.quantity > 50))
    return Response.json(
      { error: "Maximum quantity per product is 50" },
      { status: 400 },
    );
  const payments = await paymentConfig(),
    chosen = b.paymentMethod as "cash" | "instapay" | "paymob" | "geidea";
  if (!["cash","instapay","paymob","geidea"].includes(chosen) || !payments[chosen])
    return Response.json(
      { error: "Selected payment method is not available" },
      { status: 400 },
    );
  const sandbox = chosen === "paymob" ? await shopTestConfig(customer) : null;
  if (chosen === "paymob" && !sandbox)
    return Response.json(
      { error: "Paymob is not configured yet" },
      { status: 503 },
    );
  if (chosen === "instapay" && !payments.instapayImage)
    return Response.json(
      { error: "Instapay payment image is not configured yet" },
      { status: 503 },
    );
  const config = await shippingConfig(),
    gov = governorates.find(([en]) => en === b.governorate);
  if (!gov || config.enabled[gov[0]] === false)
    return Response.json(
      { error: "Choose an available governorate" },
      { status: 400 },
    );
  if (!b.address?.trim() || !b.name?.trim())
    return Response.json(
      { error: "Complete recipient and delivery address" },
      { status: 400 },
    );
  let geideaKey = '';
  const profile = chosen === 'geidea' ? await credentials('live') : null;
  if (chosen === 'geidea') {
    if (!profile) return reply({error:'Geidea is unavailable'},503);
    if (!originAllowed(r)) return reply({error:'Invalid origin'},403);
    if (typeof b.checkoutKey !== 'string' || !uuid.test(b.checkoutKey)) return reply({error:'Reopen the cart'},400);
    const owner = String(customer || verified);
    geideaKey = owner + ':' + b.checkoutKey;
    await expireAttempts();
    const previous = await replayCheckout(geideaKey);
    if (previous) return previous;
    if (!(await consumeRateLimit('geidea-checkout',owner,12,900)).allowed)
      return reply({error:'Too many attempts. Try again later.'},429);
  }
  const products: Product[] = [];
  for (const line of lines) {
    const p = await env.DB.prepare(
      "SELECT p.id,p.name_ar,p.sale_price,p.special_price,p.purchase_price,p.operating_cost,p.stock_quantity,p.reserved_quantity,p.website_quantity FROM products p WHERE p.id=? AND p.archived=0 AND p.visible_on_website=1 AND EXISTS(SELECT 1 FROM categories category WHERE category.slug=p.category AND category.visible_on_website=1)",
    )
      .bind(line.id)
      .first<Product>();
    if (
      !p ||
      line.quantity >
        Math.min(p.website_quantity, p.stock_quantity - p.reserved_quantity)
    )
      return Response.json(
        { error: `Insufficient stock for ${p?.name_ar || "product"}` },
        { status: 409 },
      );
    products.push(p);
  }
  const subtotal = lines.reduce(
      (s, x) =>
        s + effectivePrice(products.find((p) => p.id === x.id)!) * x.quantity,
      0,
    ),
    originalShipping = Number(config.prices[gov[0]] || 0),
    chargedShipping = config.freeShipping ? 0 : originalShipping,
    total = subtotal + chargedShipping,
    now = new Date().toISOString(),
    number = `NC-${now.slice(2, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    payment = chosen,
    status = payment === "instapay" || payment === "geidea" ? "awaiting_payment" : "new";
  // Sandbox uses the same catalog and shipping totals, without reserving stock or creating a sale.
  if (sandbox) {
    if (!originAllowed(r)) return reply({error:"Invalid origin"},403);
    if (typeof b.checkoutKey !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(b.checkoutKey))
      return reply({error:"Reopen the cart to start a test payment"},400);
    if (!(await consumeRateLimit("store-paymob-test",String(customer),12,900)).allowed)
      return reply({error:"Too many test attempts. Try again in 15 minutes"},429);
    const cents = Math.round(total * 100);
    if (!Number.isSafeInteger(cents) || cents < 100) return reply({error:"Invalid payment total"},400);
    const reference = `TEST-SHOP-${customer}-${b.checkoutKey}`;
    const attempt = await createPaymobAttempt(sandbox,reference,cents,{
      name:b.name.trim(),phone,email:recipient,address:b.address.trim(),city:gov[0],
    });
    return reply({testPayment:true,attempt});
  }
  await setupCustomerHistory();
  await env.DB.prepare(
    `CREATE TRIGGER IF NOT EXISTS prevent_invalid_product_reservation
     BEFORE UPDATE OF reserved_quantity,website_quantity ON products
     WHEN NEW.reserved_quantity > NEW.stock_quantity OR NEW.website_quantity < 0
     BEGIN SELECT RAISE(ABORT,'Insufficient stock'); END`,
  ).run();
  const statements = [
    env.DB.prepare(
      `INSERT INTO orders(order_number,customer_id,guest_name,verified_phone,governorate_name,delivery_address,payment_method,status,subtotal,original_shipping,charged_shipping,free_shipping,total,created_at,updated_at,source,delivery_phone,customer_email,customer_input_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'website',?,?,?)`,
    ).bind(
      number,
      customer,
      b.name,
      phone,
      gov[0],
      b.address,
      payment,
      status,
      subtotal,
      originalShipping,
      chargedShipping,
      config.freeShipping ? 1 : 0,
      total,
      now,
      now,
      b.phone || phone,
      recipient,
      JSON.stringify({name:b.name,phone:b.phone||phone,governorate:b.governorate,address:b.address,paymentMethod:b.paymentMethod,items:lines}),
    ),
    ...lines.flatMap((x) => {
      const p = products.find((v) => v.id === x.id)!;
      return [
        env.DB.prepare(
          "INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,unit_cost) VALUES((SELECT id FROM orders WHERE order_number=?),?,?,?,?,?)",
        ).bind(
          number,
          p.id,
          p.name_ar,
          x.quantity,
          effectivePrice(p),
          p.purchase_price + p.operating_cost,
        ),
        env.DB.prepare(
          "UPDATE products SET reserved_quantity=reserved_quantity+?,website_quantity=website_quantity-?,updated_at=? WHERE id=?",
        ).bind(x.quantity, x.quantity, now, p.id),
      ];
    }),
  ];
  if (profile) {
    const cents = Math.round(total*100);
    if (!Number.isSafeInteger(cents) || cents<1) return reply({error:'Invalid payment total'},400);
    try {
      const session = await createSession(profile.data,cents,b.language==='ar'?'ar':'en');
      statements.push(insertAttempt(session,profile.cipher,cents,{number,key:geideaKey}));
    } catch {
      return reply({error:b.language==='ar'?'تعذّر فتح جيديا. جرّب طريقة دفع أخرى.':'Could not open Geidea. Try another payment method.'},502);
    }
  }
  try {
    await env.DB.batch(statements);
  } catch (error) {
    if (geideaKey) {
      const previous = await replayCheckout(geideaKey);
      if (previous) return previous;
    }
    const stockChanged=error instanceof Error && /Insufficient stock/i.test(error.message);
    console.error('Store order save failed', {orderNumber:number,reason:stockChanged?'stock_conflict':'database_write_failed'});
    return Response.json(
      { error: stockChanged ? "Stock changed while placing the order. Review your cart." : "Could not save your order. Please try again or contact support." },
      { status: stockChanged ? 409 : 500 },
    );
  }
  // Keep the delivery mobile on a Google/email account for the next order.
  // It is a contact number, not a verified phone-login credential.
  if(customer)await env.DB.prepare("UPDATE customers SET phone=? WHERE id=? AND (phone IS NULL OR phone='')").bind(phone,customer).run();
  if(recipient&&emailReady()){
    const order=await env.DB.prepare('SELECT id FROM orders WHERE order_number=?').bind(number).first<{id:number}>();
    if(order){
      await env.DB.prepare("INSERT OR IGNORE INTO order_email_delivery(order_id,email,status,updated_at) VALUES(?,?,'pending',?)").bind(order.id,recipient,new Date().toISOString()).run();
      const productsText=lines.map(line=>{const p=products.find(item=>item.id===line.id)!;return `${p.name_ar} × ${line.quantity}`;}).join('\n');
      try{const sent=await sendEmail(recipient,`Neo Coffee order ${number} | طلبك من نيو كافي`,`تم تسجيل طلبك رقم ${number}\nOrder ${number} has been placed.\n\n${productsText}\n\nالإجمالي / Total: ${total} EGP\nالتوصيل / Delivery: ${gov[0]} - ${b.address}\nطريقة الدفع / Payment: ${payment}\n${payment==='geidea'?'الطلب في انتظار تأكيد الدفع من جيديا.':payment==='instapay'?'الطلب في انتظار مراجعة إيصال التحويل.':'سنتواصل معك بشأن تجهيز الطلب.'}`);await env.DB.prepare("UPDATE order_email_delivery SET status='sent',provider_id=?,sent_at=?,updated_at=? WHERE order_id=?").bind(sent.messageId,new Date().toISOString(),new Date().toISOString(),order.id).run();}
      catch{await env.DB.prepare("UPDATE order_email_delivery SET status='failed',updated_at=? WHERE order_id=?").bind(new Date().toISOString(),order.id).run();}
    }
  }
  if (geideaKey) return await replayCheckout(geideaKey) ?? reply({error:'Checkout unavailable'},503);
  return Response.json({
    ok: true,
    orderNumber: number,
    total,
    status,
    paymentMethod: payment,
  });
}
