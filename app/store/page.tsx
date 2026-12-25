import AdminApp from '../../components/admin-app';
export default async function AdminPage({searchParams}: {searchParams: Promise<{view?: string; record?: string; tab?:string}>}) {
  const {view, record, tab} = await searchParams;
  return <AdminApp initialView={view} initialRecord={Number(record)} initialTab={tab} />;
}
