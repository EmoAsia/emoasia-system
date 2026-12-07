import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { importDbState } from "@/lib/import/write";
import { requireUser } from "@/lib/session";
import { canAdministerSystem } from "@/lib/rbac";
import { ImportClient } from "./import-client";

export const metadata = { title: "Import từ Google Sheets" };
// Nhập vài nghìn dòng trong 1 transaction
export const maxDuration = 60;

export default async function ImportPage() {
  const user = await requireUser();
  if (!canAdministerSystem(user)) notFound();
  const state = await importDbState();
  const demoSeed = process.env.DEMO_SEED === "1";
  return (
    <>
      <PageHeader title="Import từ Google Sheets" crumbs={[{ href: "/admin/users", label: "Quản trị" }]} />
      <PageBody>
        {demoSeed && (
          <Alert variant="destructive">
            <AlertTitle>Môi trường đang bật DEMO_SEED=1</AlertTitle>
            <AlertDescription>
              Khi dùng dữ liệu thật, hãy xoá biến DEMO_SEED trên Vercel (Production) rồi deploy lại — nếu không, nút &quot;Reset dữ liệu demo&quot; vẫn hiện và trang Nhân sự sẽ tự tạo hồ sơ mẫu.
            </AlertDescription>
          </Alert>
        )}
        <ImportClient state={state} />
      </PageBody>
    </>
  );
}
