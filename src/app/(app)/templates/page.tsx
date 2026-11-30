import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { db } from "@/lib/data/repo";
import { TRIP_STAGE_LABEL, type TripStage } from "@/lib/domain/trip";
import { canManageTemplates } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { TemplateDialog } from "./template-dialog";

export const metadata = { title: "Mẫu tin nhắn" };
export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const user = await requireUser();
  if (!canManageTemplates(user)) notFound();
  const d = await db();
  const sent = new Map<string, number>();
  for (const m of d.messageLogs) if (m.templateId) sent.set(m.templateId, (sent.get(m.templateId) ?? 0) + 1);
  return (
    <>
      <PageHeader title="Mẫu tin nhắn" actions={<TemplateDialog />} />
      <PageBody>
        <p className="text-sm text-muted-foreground">
          Mẫu tin gửi khách qua WhatsApp / email từ trang Chuyến đi. Biến như <code>{"{{first_name}}"}</code> được thay bằng dữ liệu của chuyến đi khi soạn tin.
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
          {d.messageTemplates.map((t) => (
            <Card key={t.id} className={t.active ? "" : "opacity-60"}>
              <CardContent className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">{t.name}</div>
                    <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                      <ToneBadge t="blue">{t.stage ? TRIP_STAGE_LABEL[t.stage as TripStage] : "Mọi lúc"}</ToneBadge>
                      {!t.active && <ToneBadge t="gray">Tạm tắt</ToneBadge>}
                      <span className="text-muted-foreground">Đã gửi {sent.get(t.id) ?? 0} lần</span>
                    </div>
                  </div>
                  <TemplateDialog t={t} />
                </div>
                {t.subject && <div className="text-sm"><span className="text-muted-foreground">Tiêu đề:</span> {t.subject}</div>}
                <p className="line-clamp-6 rounded-md bg-muted/50 p-3 text-sm whitespace-pre-wrap">{t.body}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </PageBody>
    </>
  );
}
