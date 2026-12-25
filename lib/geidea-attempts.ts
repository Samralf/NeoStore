import {env} from 'cloudflare:workers';
import {setupOrders} from './orders';
import {geideaCheckout, uuid, type Mode, type createSession} from './geidea';
import {reply} from './paymob';

type Session = Awaited<ReturnType<typeof createSession>>;
type State = 'pending'|'paid'|'failed'|'expired'|'review';
type Attempt = {
  reference:string; order_number:string|null; amount_cents:number; credential_cipher:string;
  state:State; provider_id:string|null; expires:number; mode:Mode; session_id:string; updated_at:string;
};
let ready:Promise<void>|undefined;
export function setupGeidea() {
  ready ??= (async()=>{
    await setupOrders();
    await env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS geidea_attempts (
        reference TEXT PRIMARY KEY, mode TEXT NOT NULL, checkout_key TEXT UNIQUE,
        order_number TEXT UNIQUE, amount_cents INTEGER NOT NULL, session_id TEXT UNIQUE NOT NULL,
        credential_cipher TEXT NOT NULL, provider_id TEXT UNIQUE, expires INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending', updated_at TEXT NOT NULL,
        CHECK ((mode='live' AND order_number IS NOT NULL AND checkout_key IS NOT NULL)
          OR (mode='test' AND order_number IS NULL AND checkout_key IS NULL)))`),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS geidea_pending ON geidea_attempts(state,expires)'),
    ]);
  })().catch(error=>{ready=undefined;throw error;});
  return ready;
}

// Insert with the order and its inventory holds in one D1 batch. Capture the
// encrypted signing credentials so rotating keys cannot strand a payment.
export function insertAttempt(s:Session, cipher:string, cents:number, sale?:{number:string;key:string}) {
  return env.DB.prepare(`INSERT INTO geidea_attempts
    (reference,mode,checkout_key,order_number,amount_cents,session_id,credential_cipher,expires,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).bind(s.reference,sale?'live':'test',sale?.key??null,sale?.number??null,
    cents,s.sessionId,cipher,s.expires,new Date().toISOString());
}

export async function getAttempt(reference:string) {
  if (!uuid.test(reference)) return null;
  await setupGeidea();
  return env.DB.prepare('SELECT * FROM geidea_attempts WHERE reference=?').bind(reference).first<Attempt>();
}

// Match the exact encrypted settings version. Earlier keys and live orders
// must never make the current test account appear verified.
export async function lastGeideaTest(cipher:string) {
  await setupGeidea();
  const row = await env.DB.prepare(`SELECT * FROM geidea_attempts
    WHERE mode='test' AND credential_cipher=? ORDER BY rowid DESC LIMIT 1`)
    .bind(cipher).first<Attempt>();
  const last = await currentAttempt(row);
  return last ? {state:last.state,updatedAt:last.updated_at} : null;
}

export async function replayCheckout(key:string) {
  const a = await env.DB.prepare('SELECT * FROM geidea_attempts WHERE checkout_key=?').bind(key).first<Attempt>();
  if (!a) return null;
  const checkout = a.state==='pending' && a.expires>Date.now() ? geideaCheckout(a.session_id) : undefined;
  return reply({geidea:true,reference:a.reference,checkout,orderNumber:a.order_number,total:a.amount_cents/100});
}

export async function settle(a:Attempt, result:'paid'|'failed'|'expired', providerId:string|null) {
  const now = new Date().toISOString(), token = crypto.randomUUID();
  if (a.provider_id && providerId && a.provider_id !== providerId) return false;
  const statements = [
    env.DB.prepare(`UPDATE geidea_attempts SET
      state=CASE WHEN state='pending' THEN ? ELSE 'review' END,
      provider_id=COALESCE(provider_id,?),updated_at=?
      WHERE reference=? AND (provider_id IS NULL OR provider_id=?)
      AND (state='pending' OR (state IN ('expired','failed') AND ?='paid'))`)
      .bind(result,providerId,now,a.reference,providerId,result),
  ];
  if (a.order_number) {
    // Check the persisted state inside the transaction. Concurrent retries
    // cannot mark an expired order paid or release the same inventory twice.
    const isPaid = result === 'paid';
    statements.push(env.DB.prepare(`UPDATE orders SET status=?,payment_status=?,updated_at=?,mutation_token=?
      WHERE order_number=? AND payment_method='geidea' AND status='awaiting_payment'
        AND payment_status='unpaid' AND ROUND(total*100)=?
        AND EXISTS(SELECT 1 FROM geidea_attempts WHERE reference=? AND state=?)`)
      .bind(isPaid?'new':'cancelled',isPaid?'paid':'unpaid',now,token,a.order_number,a.amount_cents,a.reference,result));
    if (isPaid) {
      // A delayed payment after stock release needs reconciliation, never automatic fulfillment.
      statements.push(env.DB.prepare(`UPDATE orders SET payment_status='review',updated_at=?,mutation_token=?
        WHERE order_number=? AND payment_method='geidea' AND payment_status='unpaid'
        AND EXISTS(SELECT 1 FROM geidea_attempts WHERE reference=? AND state='review')`)
        .bind(now,token,a.order_number,a.reference));
    } else {
      statements.push(env.DB.prepare(`UPDATE products SET
        reserved_quantity=MAX(0,reserved_quantity-held.qty),
        website_quantity=MIN(stock_quantity,website_quantity+held.qty),updated_at=?
        FROM (SELECT i.product_id,SUM(i.quantity) qty FROM order_items i JOIN orders o ON i.order_id=o.id
          WHERE o.order_number=? AND o.mutation_token=? GROUP BY i.product_id) held
        WHERE products.id=held.product_id`).bind(now,a.order_number,token));
    }
  }
  await env.DB.batch(statements);
  return true;
}

// Session expiry limits checkout start. Give in-flight payments another 45
// minutes for 3DS and callback delivery before returning stock to the catalog.
const grace = 45*60*1000;
let nextCheck = 0;
export async function refreshHolds() {
  if (Date.now()<nextCheck) return;
  nextCheck=Date.now()+60000;
  try {
    const installed = await env.DB.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='geidea_attempts'").first();
    if (installed) await expireAttempts();
  } catch {
    // The catalog should remain usable if reconciliation is temporarily unavailable.
    console.error('Could not refresh Geidea stock reservations');
  }
}
export async function expireAttempts() {
  await setupGeidea();
  const rows = await env.DB.prepare("SELECT * FROM geidea_attempts WHERE state='pending' AND expires<=? LIMIT 8")
    .bind(Date.now()-grace).all<Attempt>();
  for (const row of rows.results) await settle(row,'expired',null);
}
async function currentAttempt(a:Attempt|null) {
  if (a?.state==='pending' && a.expires+grace<=Date.now()) {
    await settle(a,'expired',null);
    return getAttempt(a.reference);
  }
  return a;
}
export async function statusFor(reference:string) {
  const a = await currentAttempt(await getAttempt(reference));
  if (!a) return reply({error:'Unknown payment'},404);
  return reply({state:a.state,orderNumber:a.order_number,test:a.mode==='test'});
}
