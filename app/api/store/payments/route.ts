import { paymentConfig } from "../../../../lib/payments";
import { credentials } from "../../../../lib/geidea";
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
        c.geidea && !!await credentials('live') && {
          id: "geidea",
          nameEn: "Bank card via Geidea",
          nameAr: "بطاقة بنكية عبر جيديا",
          configured: true,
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
