import {notFound} from "next/navigation";
import AdminApp from "../../../../components/admin-app";

export default async function ProductPage({params}: {params: Promise<{id: string}>}) {
  const {id} = await params;
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) notFound();
  return <AdminApp productPage="detail" productId={Number(id)} />;
}
