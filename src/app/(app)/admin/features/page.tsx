import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/lib/data/repo";
import { canAdministerSystem } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { FeaturesForm } from "./features-form";

export const metadata = { title: "Tính năng" };

/** Quản trị › Tính năng: bật / tắt feature flag (chỉ Quản trị) */
export default async function AdminFeaturesPage() {
  const user = await requireUser();
  if (!canAdministerSystem(user)) notFound();
  const d = await db();
  return (
    <>
      <PageHeader title="Tính năng" crumbs={[{ href: "/admin/users", label: "Quản trị" }]} />
      <PageBody>
        <Card>
          <CardHeader>
            <CardTitle>Bật / tắt tính năng<InfoTip>Áp dụng ngay cho mọi người dùng. Tắt không xoá dữ liệu đã có — bật lại là dùng tiếp.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent><FeaturesForm s={d.settings} /></CardContent>
        </Card>
      </PageBody>
    </>
  );
}
