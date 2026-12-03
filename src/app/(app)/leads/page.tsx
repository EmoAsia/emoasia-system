import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { db } from "@/lib/data/repo";
import { customerKindOf, phoneKey } from "@/lib/domain/customer";
import { todayISO } from "@/lib/domain/dates";
import { countChatLeads, hasChatChannels, listChatLeads, pancakeConversationUrl, type ChatLeadStatus } from "@/lib/integrations/leads";
import { processChatEvents } from "@/lib/integrations/process";
import { canManageChatLeads } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { requestUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { LeadsList, type LeadRow } from "./leads-list";

export const metadata = { title: "Lead từ Pancake" };
export const dynamic = "force-dynamic";

const STATUS_TABS: { key: ChatLeadStatus | "ALL"; label: string }[] = [
  { key: "NEW", label: "Mới" },
  { key: "LEAD", label: "Đã tạo request" },
  { key: "LINKED", label: "Đã gắn request" },
  { key: "IGNORED", label: "Đã bỏ qua" },
  { key: "ALL", label: "Tất cả" },
];
const TYPE_TABS = [
  { key: "ALL", label: "Tất cả" },
  { key: "INBOX", label: "Inbox" },
  { key: "COMMENT", label: "Comment" },
];

/** Nguồn mặc định theo nền tảng của trang (lấy từ danh sách nguồn trong Cài đặt) */
function defaultSource(sources: string[], platform?: string): string {
  const p = (platform ?? "facebook").toLowerCase();
  const re = p.includes("insta") ? /insta/i : p.includes("zalo") ? /zalo/i : p.includes("tiktok") ? /tiktok/i : /fanpage|facebook|fb page|messenger/i;
  return sources.find((s) => re.test(s)) ?? "";
}

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ status?: string; type?: string }> }) {
  const user = await requireUser();
  if (!canManageChatLeads(user)) notFound();
  // Xử lý nốt sự kiện webhook chưa xử lý (sự kiện cũ / lỗi tạm thời)
  await processChatEvents({ limit: 500 }).catch(() => 0);

  const sp = await searchParams;
  const status = (STATUS_TABS.find((t) => t.key === sp.status)?.key ?? "NEW") as ChatLeadStatus | "ALL";
  const type = TYPE_TABS.find((t) => t.key === sp.type)?.key ?? "ALL";
  const [leads, counts, hasChannel, d] = await Promise.all([listChatLeads({ status, type }), countChatLeads(), hasChatChannels(), db()]);

  const reqById = new Map(d.requests.map((r) => [r.id, r]));
  const bookingById = new Map(d.bookings.map((b) => [b.id, b]));
  const rows: LeadRow[] = leads.map((l) => {
    // Gợi ý chống trùng: khách có cùng SĐT / email → các request của khách đó
    const pk = phoneKey(l.phone);
    const em = l.email?.toLowerCase();
    const customers = d.customers.filter((c) => (pk && (c.phoneKey ?? phoneKey(c.phone)) === pk) || (em && c.email?.toLowerCase() === em));
    const ids = new Set(customers.map((c) => c.id));
    const matches = d.requests
      .filter((r) => r.customerId && ids.has(r.customerId))
      .sort((a, b) => (b.receivedAt ?? "").localeCompare(a.receivedAt ?? ""))
      .slice(0, 5)
      .map((r) => ({ id: r.id, code: r.code ?? "", customerName: r.customerName, status: r.status, receivedAt: r.receivedAt, href: requestUrl(r) }));
    const linked = l.requestId ? reqById.get(l.requestId) : undefined;
    return {
      ...l,
      pancakeUrl: pancakeConversationUrl(l.pageId, l.externalId),
      defaultSource: defaultSource(d.settings.requestSources, l.platform),
      customerMatch: customers[0]
        ? {
            name: customers[0].name,
            kind: customers.some((c) => customerKindOf(c.id, d.requests, bookingById) === "CUSTOMER") ? "CUSTOMER" : "LEAD",
            booked: d.requests.filter((r) => r.customerId && ids.has(r.customerId) && r.bookingId && bookingById.get(r.bookingId)?.status !== "CANCELLED").length,
          }
        : undefined,
      matches,
      linkedHref: linked ? requestUrl(linked) : undefined,
      linkedLabel: linked ? `${linked.code ?? ""} — ${linked.customerName}` : l.requestCode,
    };
  });

  const sales = d.users
    .filter((u) => u.active && (u.role === "SALES" || u.role === "SALES_MANAGER" || (u.teams ?? []).includes("SALES")))
    .map((u) => ({ id: u.id, name: u.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "vi"));

  const qs = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ status, type, ...patch });
    if (p.get("status") === "NEW") p.delete("status");
    if (p.get("type") === "ALL") p.delete("type");
    const s = p.toString();
    return s ? `/leads?${s}` : "/leads";
  };
  const total = counts.NEW + counts.LEAD + counts.LINKED + counts.IGNORED;

  return (
    <>
      <PageHeader title="Lead từ Pancake" />
      <PageBody>
        <p className="text-sm text-muted-foreground">
          Hội thoại có tin nhắn của khách trên các trang đã nối Pancake. Tạo request để giao cho sales, gắn vào request có sẵn nếu là lead / khách hàng cũ, hoặc bỏ qua tin rác.
        </p>
        {!hasChannel && (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Chưa nối trang nào. Quản trị vào <b>Cài đặt › Tích hợp</b> để thêm trang Pancake và webhook.
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Lọc theo trạng thái" className="flex flex-wrap gap-1">
            {STATUS_TABS.map((t) => {
              const n = t.key === "ALL" ? total : counts[t.key];
              return (
                <Link
                  key={t.key}
                  href={qs({ status: t.key })}
                  aria-current={status === t.key ? "page" : undefined}
                  className={cn("rounded-full border px-3 py-1 text-sm", status === t.key ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}
                >
                  {t.label} <b className="tabular-nums">{n}</b>
                </Link>
              );
            })}
          </nav>
          <nav aria-label="Lọc theo loại" className="flex gap-1">
            {TYPE_TABS.map((t) => (
              <Link
                key={t.key}
                href={qs({ type: t.key })}
                aria-current={type === t.key ? "page" : undefined}
                className={cn("rounded-md border px-2.5 py-1 text-xs", type === t.key ? "border-foreground font-medium" : "text-muted-foreground hover:bg-muted")}
              >
                {t.label}
              </Link>
            ))}
          </nav>
        </div>
        <LeadsList rows={rows} sales={sales} sources={d.settings.requestSources} today={todayISO()} emptyText={status === "NEW" ? "Không có hội thoại mới cần xử lý." : "Không có hội thoại nào."} />
      </PageBody>
    </>
  );
}
