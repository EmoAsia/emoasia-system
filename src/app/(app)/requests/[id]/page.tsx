import { redirect } from "next/navigation";

/** Request nay là một phần của trang Chuyến đi */
export default async function RequestRedirect({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/trips/${(await params).id}`);
}
