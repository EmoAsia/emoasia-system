import { settlementEnabled } from "@/lib/features";
import { InfoTip } from "@/components/info-tip";
import { Receipt } from "lucide-react";
import { quotesEnabled } from "@/lib/features";
import Link from "next/link";
import {
  AtSign, MessagesSquare, BadgeAlert, BadgeCheck, Hourglass, ListChecks, UserPlus, CalendarClock, ChevronRight, CircleDollarSign, ClipboardCheck, ClipboardList, Inbox, PartyPopper, PhoneCall, Plane, Send, Star, Truck, X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { FileSpreadsheet, Users } from "lucide-react";
import { NoteBody } from "@/components/note-body";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { listNotifications, notificationHref } from "@/lib/data/notifications";
import { allBookingViews, db } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { ROLE_LABEL } from "@/lib/domain/labels";
import { requireUser } from "@/lib/session";
import { chatLeadScope, canManageSupplierBank, canManageSupplierStatus } from "@/lib/rbac";
import { supplierAlertsData } from "@/lib/data/supplier-alerts";
import { ALERT_KIND_LABEL, alertAudience, type SupplierAlertKind } from "@/lib/domain/supplier-alerts";
import { countNewChatLeads } from "@/lib/integrations/leads";
import { TASK_KIND_LABEL, dueLabel, todayTasks, type Task, type TaskKind } from "@/lib/today";
import { cn } from "@/lib/utils";
import { MarkAllReadButton } from "./notifications/mark-read-button";

export const metadata = { title: "Hôm nay" };
export const dynamic = "force-dynamic";

const ICON: Record<TaskKind, LucideIcon> = {
  confirmed: BadgeCheck,
  ops_unassigned: UserPlus,
  supplier_hold: Hourglass,
  checklist: ListChecks,
  cutoff: CalendarClock,
  import_cost: FileSpreadsheet,
  settle: Receipt,
  settle_review: Receipt,
  new_lead: Inbox,
  follow_up: PhoneCall,
  payment: CircleDollarSign,
  send_to_ops: Send,
  guest_info: Users,
  flight: Plane,
  ops_pending: ClipboardList,
  ops_close: ClipboardCheck,
  margin: BadgeAlert,
  departing: Plane,
  review: Star,
};

/** Thông báo nội bộ (đồng nghiệp làm gì đó với chuyến đi) — hiện người làm + nội dung */
const INTERNAL_KINDS = new Map<string, string>([["BOOKING_CHANGED", "✏️"], ["OPS_ASSIGNED", "🧭"], ["SETTLEMENT", "🧾"], ["LEAD_ASSIGNED", "📥"]]);

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ k?: string }> }) {
  const user = await requireUser();
  const today = todayISO();
  const { k } = await searchParams;
  /** Lọc theo loại việc (bấm chip) — ?k=follow_up thay trang "Follow-up hôm nay" cũ */
  const kind = k && k in TASK_KIND_LABEL ? (k as TaskKind) : undefined;
  const d = await db();
  const views = await allBookingViews(today);
  const tasks = todayTasks({
    user,
    today,
    requests: d.requests,
    bookings: d.bookings,
    finance: new Map(views.map((v) => [v.booking.id, v.finance])),
    paymentDues: d.paymentDues,
    quotes: quotesEnabled(d.settings) ? d.quotes : [],
    services: d.services,
    travellers: d.travellers,
    flights: d.flights,
    settlement: settlementEnabled(d.settings),
  });
  const mentions = await listNotifications(user.id, { unreadOnly: true, limit: 20 });
  const leadScope = chatLeadScope(user);
  const newChatLeads = leadScope ? await countNewChatLeads(leadScope === "MINE" ? user.id : undefined) : 0;
  const seeSupStatus = canManageSupplierStatus(user), seeSupBank = canManageSupplierBank(user);
  const supAlerts = seeSupStatus || seeSupBank ? (await supplierAlertsData()).alerts.filter((a) => (alertAudience(a.kind) === "bank" ? true : seeSupStatus)) : [];
  const supKinds = new Map<SupplierAlertKind, number>();
  for (const a of supAlerts) supKinds.set(a.kind, (supKinds.get(a.kind) ?? 0) + 1);
  const supCount = new Set(supAlerts.map((a) => a.supplierId ?? "")).size;
  const users = new Map(d.users.map((u) => [u.id, u]));
  const people = d.users.map((u) => ({ id: u.id, name: u.name }));

  const shown = kind ? tasks.filter((t) => t.kind === kind) : tasks;
  const urgent = shown.filter((t) => t.urgency === 0);
  const todayList = shown.filter((t) => t.urgency === 1);
  const later = shown.filter((t) => t.urgency === 2);
  const counts = new Map<TaskKind, number>();
  for (const t of tasks) counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1);
  const hello = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "long", day: "numeric", month: "numeric" }).format(new Date());
  const firstName = user.name.replace(/\(.*\)/, "").trim().split(/\s+/).at(-1);

  return (
    <>
      <PageHeader title="Hôm nay" />
      <PageBody>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Chào {firstName} 👋</h1>
            <p className="text-sm text-muted-foreground first-letter:uppercase">
              {hello} · {tasks.length === 0 && mentions.length === 0 ? "không có việc nào đang chờ" : `${tasks.filter((t) => t.urgency === 0).length} việc gấp, ${tasks.length} việc cần xử lý${mentions.length ? `, ${mentions.length} tin nhắc bạn` : ""}`}
            </p>
          </div>
          {counts.size > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {[...counts].map(([c, n]) => (
                <Link
                  key={c}
                  href={kind === c ? "/" : `/?k=${c}`}
                  aria-pressed={kind === c}
                  className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors", kind === c ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}
                >
                  {TASK_KIND_LABEL[c]} <b>{n}</b>
                  {kind === c && <X className="size-3" aria-label="Bỏ lọc" />}
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 space-y-4">
            {!kind && newChatLeads > 0 && (
              <Link href="/leads" className="flex items-center gap-3 rounded-xl border border-l-4 border-l-blue-500 bg-card px-4 py-3 text-sm transition-colors hover:bg-muted/50">
                <MessagesSquare className="size-5 shrink-0 text-blue-600" />
                <span className="flex-1"><b>{newChatLeads} lead mới từ Pancake</b>{leadScope === "MINE" ? " đang gán cho bạn — tạo request hoặc bỏ qua tin rác" : " — tạo request và giao sales, hoặc bỏ qua tin rác"}</span>
                <ChevronRight className="size-4 text-muted-foreground" />
              </Link>
            )}
            {!kind && supAlerts.length > 0 && (
              <Link href="/suppliers#can-xu-ly" className="flex items-center gap-3 rounded-xl border border-l-4 border-l-amber-500 bg-card px-4 py-3 text-sm transition-colors hover:bg-muted/50">
                <Truck className="size-5 shrink-0 text-amber-600" />
                <span className="flex-1"><b>Nhà cung cấp cần xử lý ({supCount})</b> — {[...supKinds].map(([k, n]) => `${ALERT_KIND_LABEL[k]} ${n}`).join(" · ")}</span>
                <ChevronRight className="size-4 text-muted-foreground" />
              </Link>
            )}
            {kind && shown.length === 0 && (
              <Card>
                <CardContent className="py-8 text-center text-sm text-muted-foreground">
                  Không có việc “{TASK_KIND_LABEL[kind]}” nào đang chờ · <Link href="/" className="underline">Xem tất cả</Link>
                </CardContent>
              </Card>
            )}
            {!kind && tasks.length === 0 && newChatLeads === 0 && supAlerts.length === 0 && (
              <Card>
                <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
                  <PartyPopper className="size-8 text-primary" />
                  <p className="font-medium">Không có việc nào đang chờ</p>
                  <p className="text-sm text-muted-foreground">Xem <Link href="/pipeline" className="underline">Pipeline</Link> hoặc <Link href="/overview" className="underline">Tổng quan</Link>.</p>
                </CardContent>
              </Card>
            )}
            <TaskSection title="Gấp" desc="Quá hạn hoặc cần làm ngay" tasks={urgent} today={today} accent="border-l-red-500" />
            <TaskSection title="Trong hôm nay" desc="Đến hạn hôm nay / cần xử lý" tasks={todayList} today={today} accent="border-l-amber-500" />
            <TaskSection title="Sắp tới" desc="Chuẩn bị trước" tasks={later} today={today} accent="border-l-sky-500" />
          </div>

          <Card className="gap-3 self-start xl:sticky xl:top-18">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><AtSign className="size-4" /> Dành cho bạn<InfoTip>Đồng nghiệp @nhắc bạn, khách mở chương trình — chưa đọc</InfoTip></CardTitle>
              {mentions.length > 0 && (
                <CardAction>
                  <MarkAllReadButton />
                </CardAction>
              )}
            </CardHeader>
            <CardContent className="space-y-2">
              {mentions.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">Không có tin mới.</p>}
              {mentions.map((n) => {
                const actor = n.actorId ? users.get(n.actorId) : undefined;
                const trip = n.requestId ? d.requests.find((r) => r.id === n.requestId) : undefined;
                const bk = n.bookingId ? d.bookings.find((b) => b.id === n.bookingId) : undefined;
                return (
                  <Link key={n.id} href={notificationHref(n)} className="block rounded-lg border p-3 text-sm transition-colors hover:bg-muted/50">
                    <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
                      <span>{n.kind === "SUPPLIER_REPLY" && !n.actorId ? <b className="text-foreground">Nhà cung cấp</b> : n.kind === "SUPPLIER_REPLY" ? <><b className="text-foreground">{actor?.name ?? "?"}</b> {actor && ROLE_LABEL[actor.role]}</> : INTERNAL_KINDS.has(n.kind) ? <><b className="text-foreground">{actor?.name ?? "?"}</b> {actor && ROLE_LABEL[actor.role]}</> : n.kind !== "MENTION" ? <b className="text-foreground">Khách hàng</b> : <><b className="text-foreground">{actor?.name ?? "?"}</b> {actor && ROLE_LABEL[actor.role]}</>}</span>
                      <time>{timeFmt.format(new Date(n.createdAt))}</time>
                    </div>
                    <div className="mt-0.5 text-xs font-medium">{bk?.customerName ?? trip?.customerName} <span className="font-mono text-muted-foreground">{bk?.code ?? trip?.code}</span></div>
                    {INTERNAL_KINDS.has(n.kind) ? (
                      <p className="mt-1">{INTERNAL_KINDS.get(n.kind)} {n.text}</p>
                    ) : n.kind === "SUPPLIER_REPLY" ? (
                      <p className="mt-1">📦 {n.text ?? "Nhà cung cấp đã trả lời yêu cầu đặt dịch vụ — xem Phiếu điều tour"}</p>
                    ) : n.kind === "QUOTE_CONFIRMED" ? (
                      <p className="mt-1">✅ Khách đã <b>xác nhận</b> chương trình <b>RV{d.quotes.find((x) => x.id === n.quoteId)?.revision ?? ""}</b> — liên hệ nhận cọc, chốt booking</p>
                    ) : n.kind === "QUOTE_VIEWED" ? (
                      <p className="mt-1">👀 Khách đã mở chương trình <b>RV{d.quotes.find((x) => x.id === n.quoteId)?.revision ?? ""}</b> — nên follow-up ngay</p>
                    ) : (
                      <p className="mt-1 line-clamp-3 whitespace-pre-wrap">{n.body ? <NoteBody body={n.body} people={people} meId={user.id} /> : null}</p>
                    )}
                  </Link>
                );
              })}
              <Button asChild variant="ghost" size="sm" className="w-full">
                <Link href="/notifications">Tất cả thông báo <ChevronRight /></Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </PageBody>
    </>
  );
}

function TaskSection({ title, desc, tasks, today, accent }: { title: string; desc: string; tasks: Task[]; today: string; accent: string }) {
  if (tasks.length === 0) return null;
  return (
    <Card className="gap-2">
      <CardHeader>
        <CardTitle>{title} <span className="text-muted-foreground">({tasks.length})</span><InfoTip>{desc}</InfoTip></CardTitle>
      </CardHeader>
      <CardContent className="px-3">
        <ul className="divide-y">
          {tasks.map((t) => {
            const Icon = ICON[t.kind];
            const due = dueLabel(t.due, today);
            const showDue = due && !["review", "departing"].includes(t.kind) && !(t.kind === "new_lead" && due.tone !== "red");
            return (
              <li key={t.key}>
                <Link href={t.href} className={cn("group flex items-center gap-3 rounded-md border-l-2 px-3 py-2.5 transition-colors hover:bg-muted/50", accent)}>
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted"><Icon className="size-4" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 text-sm">
                      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{TASK_KIND_LABEL[t.kind]}</span>
                      <span className="min-w-0 max-w-full truncate font-medium">{t.title}</span>
                    </div>
                    <div className="line-clamp-2 text-sm text-muted-foreground sm:line-clamp-1">{t.detail}</div>
                  </div>
                  {showDue ? (
                    <ToneBadge t={due.tone} className="shrink-0">{due.tone === "gray" && t.due ? fmtDate(t.due) : due.text}</ToneBadge>
                  ) : (
                    t.due && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline"><CalendarClock className="mr-1 inline size-3" />{fmtDate(t.due)}</span>
                  )}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </Link>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
