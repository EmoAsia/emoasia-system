import { redirect } from "next/navigation";

/** Trang "Follow-up hôm nay" cũ đã gộp vào Hôm nay (lọc theo loại việc) — giữ đường dẫn cũ */
export default function FollowUpsPage() {
  redirect("/requests?tab=open&quick=fu_due");
}
