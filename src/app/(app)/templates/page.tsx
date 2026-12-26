import Link from "next/link";
import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { ListBox, Pill } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UrlTabs } from "@/components/url-tabs";
import { db } from "@/lib/data/repo";
import { BLOCK_KINDS, BLOCK_KIND_LABEL } from "@/lib/domain/program";
import { TRIP_STAGE_LABEL, type TripStage } from "@/lib/domain/trip";
import { canManageHR } from "@/lib/hr/access";
import { CONTRACT_KIND_LABEL } from "@/lib/hr/contract";
import { contractLists } from "@/lib/hr/contract-data";
import { DEPARTMENT_LABEL } from "@/lib/hr/domain";
import { canManageContentBlocks, canManageTemplates } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { pickTab } from "@/lib/tabs";
import { cn } from "@/lib/utils";
import { ContentBlockDialog } from "./content-block-dialog";
import { ContractTemplateDialog } from "./contract-templates";
import { TemplateDialog } from "./template-dialog";

export const metadata = { title: "Mẫu nội dung" };
export const dynamic = "force-dynamic";

/** Quản lý › Mẫu nội dung: mẫu tin nhắn gửi khách + thư viện đoạn nội dung chương trình (tiếng Anh) + mẫu hợp đồng nhân viên */
export default async function TemplatesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const msgs = canManageTemplates(user);
  const blocks = canManageContentBlocks(user);
  const hr = canManageHR(user);
  if (!msgs && !blocks && !hr) notFound();
  const tabs = [...(msgs ? (["messages"] as const) : []), ...(blocks ? (["blocks"] as const) : []), ...(hr ? (["contracts"] as const) : [])];
  const tab = pickTab((await searchParams).tab, tabs);
  const d = await db(), contracts = hr ? (await contractLists()).templates : [];
  const sent = new Map<string, number>();
  for (const m of d.messageLogs) if (m.templateId) sent.set(m.templateId, (sent.get(m.templateId) ?? 0) + 1);
  return (
    <>
      <PageHeader title="Mẫu nội dung" />
      <PageBody>
        <UrlTabs value={tab} first={tabs[0]}>
          <TabsList>
            {msgs && <TabsTrigger value="messages">Tin nhắn ({d.messageTemplates.length})</TabsTrigger>}
            {blocks && <TabsTrigger value="blocks">Đoạn chương trình ({d.contentBlocks.length})</TabsTrigger>}
            {hr && <TabsTrigger value="contracts">Hợp đồng ({contracts.length})</TabsTrigger>}
          </TabsList>
          {msgs && (
            <TabsContent value="messages" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">Mẫu tin gửi khách<InfoTip>Mẫu tin gửi khách qua WhatsApp / email / Pancake từ trang request / booking. Biến như <code>{"{{first_name}}"}</code> được thay bằng dữ liệu của chuyến đi khi soạn tin.</InfoTip></p>
                <TemplateDialog />
              </div>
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
                {d.messageTemplates.length === 0 && <p className="text-sm text-muted-foreground">Chưa có mẫu tin.</p>}
              </div>
            </TabsContent>
          )}
          {blocks && (
            <TabsContent value="blocks" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">Thư viện đoạn nội dung<InfoTip>Các đoạn tiếng Anh dùng lại trong chương trình gửi khách. Đoạn “Mặc định” tự gắn vào báo giá mới và tour mới; sales sửa riêng cho từng khách được. Mốc tuổi viết bằng biến <code>{"{{child_from}}"}</code>, <code>{"{{child_to}}"}</code>, <code>{"{{adult_from}}"}</code>: trang khách điền theo mốc của báo giá.</InfoTip></p>
                <ContentBlockDialog />
              </div>
              {BLOCK_KINDS.map((k) => (
                <Card key={k} className="gap-2">
                  <CardHeader><CardTitle>{BLOCK_KIND_LABEL[k]}</CardTitle></CardHeader>
                  <CardContent className="divide-y">
                    {d.contentBlocks.filter((b) => b.kind === k).map((b) => (
                      <div key={b.id} className={cn("flex gap-3 py-2", !b.active && "opacity-50")}>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium">{b.title} {b.isDefault && <ToneBadge t="blue" className="ml-1">Mặc định</ToneBadge>}{!b.active && <ToneBadge t="gray" className="ml-1">Ngưng</ToneBadge>}</div>
                          <p className="text-sm text-muted-foreground">{b.bodyEn}</p>
                        </div>
                        <ContentBlockDialog b={b} />
                      </div>
                    ))}
                    {!d.contentBlocks.some((b) => b.kind === k) && <p className="py-2 text-sm text-muted-foreground">Chưa có.</p>}
                  </CardContent>
                </Card>
              ))}
            </TabsContent>
          )}
          {hr && (
            <TabsContent value="contracts" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">Mẫu hợp đồng nhân viên<InfoTip>Lập hợp đồng cho từng người ở Nhân viên, cột Hợp đồng. Mẫu nạp sẵn chưa được luật sư soát: đọc lại trước khi dùng thật.</InfoTip></p>
                <ContractTemplateDialog all={contracts.map(({ sections: _, ...t }) => t)} />
              </div>
              <ListBox className="divide-y">
                {contracts.map((t) => (
                  <Link key={t.id} href={`/templates/contracts/${t.id}`} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm hover:bg-muted", !t.active && "opacity-60")}>
                    <b className="min-w-0 flex-1 basis-full font-medium sm:basis-0">{t.name}</b>
                    <span className="text-muted-foreground">{t.departments.length ? t.departments.map((x) => DEPARTMENT_LABEL[x]).join(", ") : "Mọi phòng"}</span>
                    <Pill tone="blue">{CONTRACT_KIND_LABEL[t.kind]}</Pill>
                    {!t.active && <Pill>Ngừng dùng</Pill>}
                  </Link>
                ))}
                {contracts.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">Chưa có mẫu hợp đồng.</p>}
              </ListBox>
            </TabsContent>
          )}
        </UrlTabs>
      </PageBody>
    </>
  );
}
