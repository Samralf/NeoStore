import {env} from "cloudflare:workers";
import {setupOrders} from "./orders";
import {setupCustomerPasswords} from "./customer-password";
import {setupGoogleAuth} from "./google-auth";
import {customerHistorySchema} from "./customer-history-schema.mjs";

let ready: Promise<void> | undefined;
export async function setupCustomerHistory() {
  ready ??= (async () => {
    if (await env.DB.prepare("SELECT 1 FROM sqlite_schema WHERE type='view' AND name='crm_customer_directory'").first()) return;
    await setupCustomerPasswords();
    await setupOrders();
    await setupGoogleAuth();
    await env.DB.batch(customerHistorySchema.map(sql => env.DB.prepare(sql)));
  })();
  try { await ready; } catch (error) { ready = undefined; throw error; }
}
