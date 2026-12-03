import { redirect } from "next/navigation";

/** Địa chỉ cũ /leads/<id> → hộp thư 3 cột, mở sẵn hội thoại */
export default async function LeadChatRedirect({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/leads?status=ALL&c=${encodeURIComponent((await params).id)}`);
}
