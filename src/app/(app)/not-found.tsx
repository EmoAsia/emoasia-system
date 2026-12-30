import Link from "next/link";
import { PageBody, PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { can, canViewRequests } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

/** Link sai, đối tượng đã xoá, hoặc vừa chuyển cho người khác nên không còn quyền xem */
export default async function NotFound() {
  const user = await currentUser();
  return (
    <>
      <PageHeader title="Không tìm thấy" />
      <PageBody>
        <div className="mx-auto mt-8 max-w-md space-y-4 rounded-xl border bg-card px-6 py-12 text-center">
          <h1 className="text-lg font-semibold">Không tìm thấy, hoặc bạn không còn quyền xem</h1>
          <p className="text-sm text-muted-foreground">Có thể đã xoá hoặc vừa chuyển cho người khác. Hỏi quản lý nếu bạn vẫn phụ trách.</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild><Link href="/">Dashboard</Link></Button>
            {user && canViewRequests(user) && <Button asChild variant="outline"><Link href="/requests">Requests</Link></Button>}
            {can(user, "booking.view") && <Button asChild variant="outline"><Link href="/bookings">Bookings</Link></Button>}
          </div>
        </div>
      </PageBody>
    </>
  );
}
