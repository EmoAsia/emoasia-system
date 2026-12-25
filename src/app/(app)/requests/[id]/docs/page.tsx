import { requestRoute } from "../../../_trip/routes";

export const metadata = { title: "Tài liệu" };
export const dynamic = "force-dynamic";

export default async function RequestSectionPage({ params }: { params: Promise<{ id: string }> }) {
  return requestRoute((await params).id, "docs");
}
