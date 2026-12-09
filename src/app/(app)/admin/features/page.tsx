import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/lib/data/repo";
import { isAdmin } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { FeaturesForm } from "./features-form";
import { AiAccessForm } from "./ai-access-form";
import { ROLE_LABEL } from "@/lib/domain/labels";
import { ROLES } from "@/lib/domain/types";
import { aiAccessFor } from "@/lib/mcp/access";

export const metadata = { title: "Tính năng" };

/** Quản trị › Tính năng: bật / tắt feature flag (chỉ Quản trị) */
export default async function AdminFeaturesPage() {
  const user = await requireUser();
  if (!isAdmin(user)) notFound();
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
        <Card id="ai">
          <CardHeader>
            <CardTitle>Quyền của AI theo vai trò<InfoTip>AI (Claude Desktop / Claude Code qua token cá nhân) làm thay người dùng sở hữu token, không bao giờ vượt quyền của người đó trong app. Đọc tắt: token của vai trò này không dùng được. Chưa lưu lần nào: Đọc bật, Ghi tắt. Có hiệu lực ngay.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent>
            <AiAccessForm rows={ROLES.map((r) => ({ role: r, label: ROLE_LABEL[r], ...aiAccessFor(d.settings, r) }))} />
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
