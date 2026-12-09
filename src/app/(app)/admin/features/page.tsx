import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/lib/data/repo";
import { isAdmin } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { FeaturesForm } from "./features-form";
import { AiScopesForm } from "./ai-scopes-form";
import { ROLE_LABEL } from "@/lib/domain/labels";
import { ROLES } from "@/lib/domain/types";
import { AI_SCOPES, AI_SCOPE_INFO, AI_SCOPE_LABEL, AI_WRITE_SCOPES, aiScopesFor, roleSupportsScope } from "@/lib/mcp/scopes";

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
            <CardTitle>Quyền của AI theo vai trò<InfoTip>AI (Claude Desktop / Claude Code qua token cá nhân) đại diện người tạo token: chỉ dùng được nhóm tick cho vai trò của người đó, và không bao giờ vượt quyền vai trò trong app (— là vai trò không làm được việc này). Chưa lưu lần nào: mọi nhóm đọc được bật, nhóm ghi tắt. Có hiệu lực ngay với mọi token.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent>
            <AiScopesForm
              cols={AI_SCOPES.map((k) => ({ key: k, label: AI_SCOPE_LABEL[k], info: AI_SCOPE_INFO[k], write: AI_WRITE_SCOPES.includes(k) }))}
              rows={ROLES.map((r) => {
                const on = aiScopesFor(d.settings, r);
                return { role: r, label: ROLE_LABEL[r], cells: Object.fromEntries(AI_SCOPES.map((k) => [k, roleSupportsScope(r, k) ? on.includes(k) : null])) };
              })}
            />
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
