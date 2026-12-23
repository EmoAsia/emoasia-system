import { redirect } from "next/navigation";

/** Xe & tuyến đã gộp vào Dịch vụ & giá › Xe — giữ link cũ */
export default async function TransportRedirect({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const tab = (await searchParams).tab;
  redirect(`/suppliers?tab=transport${tab ? `&sub=${encodeURIComponent(tab)}` : ""}`);
}
