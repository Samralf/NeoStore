import {env} from "cloudflare:workers";
import {isAuthenticated} from "../../../lib/auth";
import {setupCustomerHistory} from "../../../lib/customer-history";

const reply = (body: unknown, status=200) => Response.json(body, {status, headers:{"cache-control":"private, no-store"}});
type HistoryRow = {
  id:number; order_number:string; created_at:string; status:string; payment_method:string; payment_status:string;
  subtotal:number; discount:number; charged_shipping:number; total:number;
  item_id:number|null; product_id:number|null; product_name:string|null; quantity:number|null; unit_price:number|null;
};

export async function GET(request:Request) {
  if (!await isAuthenticated(request)) return reply({error:"غير مصرح"},401);
  await setupCustomerHistory();
  const params = new URL(request.url).searchParams;
  const code = params.get("code"), id = params.get("id");
  if (code !== null || id !== null) {
    const customer = code !== null
      ? await env.DB.prepare("SELECT * FROM crm_customer_directory WHERE customer_code=?").bind(code.trim().toUpperCase()).first()
      : await env.DB.prepare("SELECT * FROM crm_customer_directory WHERE id=?").bind(Number(id) || 0).first();
    if (!customer) return reply({error:"العميل غير موجود"},404);
    const {results} = await env.DB.prepare(`SELECT o.id,o.order_number,o.created_at,o.status,o.payment_method,o.payment_status,
      o.subtotal,o.discount,o.charged_shipping,o.total,i.id item_id,i.product_id,i.product_name,i.quantity,i.unit_price
      FROM crm_customer_orders link JOIN orders o ON o.id=link.order_id
      LEFT JOIN order_items i ON i.order_id=o.id WHERE link.customer_code=?
      ORDER BY o.created_at DESC,o.id DESC,i.id`).bind(customer.customer_code).all<HistoryRow>();
    type Entry = Omit<HistoryRow,"item_id"|"product_id"|"product_name"|"quantity"|"unit_price"> &
      {items:{product_id:number|null;product_name:string|null;quantity:number|null;unit_price:number|null}[]};
    const orders = new Map<number,Entry>();
    for (const {item_id,product_id,product_name,quantity,unit_price,...order} of results) {
      let entry = orders.get(order.id);
      if (!entry) { entry = {...order,items:[]}; orders.set(order.id,entry); }
      if (item_id !== null) entry.items.push({product_id,product_name,quantity,unit_price});
    }
    return reply({customer,orders:[...orders.values()]});
  }
  const {results} = await env.DB.prepare(`SELECT c.*,COUNT(o.id) order_count,
    COALESCE(SUM(CASE WHEN o.status!='cancelled' THEN o.total ELSE 0 END),0) total_spent,MAX(o.created_at) last_order
    FROM crm_customer_directory c LEFT JOIN crm_customer_orders link ON link.customer_code=c.customer_code
    LEFT JOIN orders o ON o.id=link.order_id GROUP BY c.customer_code ORDER BY c.created_at DESC,c.id DESC`).all();
  return reply(results);
}
