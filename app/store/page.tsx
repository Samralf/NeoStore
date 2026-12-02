import AdminApp from '../../components/admin-app';
export default async function AdminPage({searchParams}: {searchParams: Promise<{view?: string; record?: string}>}) {
  const {view, record} = await searchParams;
  return <AdminApp initialView={view} initialRecord={Number(record)} />;
}
