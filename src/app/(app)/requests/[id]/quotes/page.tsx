import { requestRoute } from "../../../_trip/routes";

export const metadata = { title: "Itinerary & Pricing" };
export const dynamic = "force-dynamic";
/** Báo giá bằng AI chạy tiếp sau khi trả trang (`after`), 1–3 phút */
export const maxDuration = 300;

export default async function RequestSectionPage({ params }: { params: Promise<{ id: string }> }) {
  return requestRoute((await params).id, "quotes");
}
