import AdminApp from "../../../components/admin-app";

export default async function ProductsPage({searchParams}: {searchParams: Promise<{tab?: string}>}) {
  const {tab} = await searchParams;
  return <AdminApp productPage={tab === "settings" ? "settings" : "list"} />;
}
