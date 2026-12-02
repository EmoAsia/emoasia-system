import { requestRoute } from "../../_trip/routes";

export const dynamic = "force-dynamic";

/** Request chưa chốt (lead). Đã chốt → /bookings/<id> */
export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  return requestRoute((await params).id, "overview");
}
