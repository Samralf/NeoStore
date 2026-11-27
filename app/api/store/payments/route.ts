import { paymentConfig } from "../../../../lib/payments";
import { customerId } from "../../../../lib/customer-session";
import { shopTestConfig } from "../../../../lib/paymob";
export async function GET(request: Request) {
  const c = await paymentConfig();
  const sandbox = c.paymob && !!await shopTestConfig(await customerId(request));
  return Response.json(
    {
      methods: [
        c.cash && {
          id: "cash",
          nameEn: "Cash on delivery",
          nameAr: "الدفع عند الاستلام",
          configured: true,
        },
        c.instapay && {
          id: "instapay",
          nameEn: "Instapay",
          nameAr: "إنستاباي",
          image: c.instapayImage,
          configured: Boolean(c.instapayImage),
        },
        c.paymob && {
          id: "paymob",
          nameEn: sandbox ? "Paymob — test payment" : "Paymob",
          nameAr: sandbox ? "Paymob — دفع تجريبي" : "Paymob",
          configured: sandbox,
        },
      ].filter(Boolean),
    },
    { headers: { "cache-control": "private, no-store", "vary": "Cookie" } },
  );
}
