import { payRequestsData } from "@/lib/data/payment-requests";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import { InfoTip } from "@/components/info-tip";
import { quotesEnabled } from "@/lib/features";
import Link from "next/link";
import { CalendarClock, ChevronRight } from "lucide-react";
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
import { can, canManageFinance, canSeeBooking, canSeeRequest, canViewRequests, chatLeadScope, canManageSupplierBank, canManageSupplierStatus } from "@/lib/rbac";
import { monthFigures } from "@/lib/domain/overview";
import { moneyShort } from "@/lib/format";
import { supplierAlertsData } from "@/lib/data/supplier-alerts";
import { ALERT_KIND_LABEL, alertAudience, type SupplierAlertKind } from "@/lib/domain/supplier-alerts";
import { countNewChatLeads } from "@/lib/integrations/leads";
import { TASK_KIND_LABEL, TASK_SIDE, TASK_SIDE_LABEL, dueLabel, todayTasks, type Task, type TaskKind, type TaskSide } from "@/lib/today";
import { cn } from "@/lib/utils";
import { MarkAllReadButton } from "./notifications/mark-read-button";
import { FollowUpDialog } from "@/components/follow-up-form";
import { leadUrl } from "@/lib/trip-nav";

export const metadata = { title: "Hôm nay" };
export const dynamic = "force-dynamic";

/** Thông báo nội bộ (đồng nghiệp làm gì đó với chuyến đi) — hiện người làm + nội dung */
const INTERNAL_KINDS = new Map<string, string>([["BOOKING_CHANGED", ""], ["OPS_ASSIGNED", ""], ["SETTLEMENT", ""], ["LEAD_ASSIGNED", ""]]);

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

type TodayParams = { k?: string; s?: string; u?: string; g?: string };

export default async function TodayPage({ searchParams }: { searchParams: Promise<TodayParams> }) {
  const user = await requireUser();
  const today = todayISO();
  const sp = await searchParams;
  /** Lọc theo loại việc (bấm chip) — ?k=follow_up thay trang "Follow-up hôm nay" cũ */
  const kind = sp.k && sp.k in TASK_KIND_LABEL ? (sp.k as TaskKind) : undefined;
  /** Mảng: bán hàng / điều hành / cần rà */
  const side = sp.s && sp.s in TASK_SIDE_LABEL ? (sp.s as TaskSide) : undefined;
  /** Người phụ trách: "me" / id / "none" (chưa giao) */
  const owner = sp.u || undefined;
  const grouped = sp.g === "trip";
  const href = (patch: Partial<TodayParams>) => {
    const p = new URLSearchParams();
    for (const [key, v] of Object.entries({ k: kind, s: side, u: owner, g: grouped ? "trip" : undefined, ...patch })) if (v) p.set(key, v);
    const q = p.toString();
    return q ? `/?${q}` : "/";
  };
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
    followUps: d.followUps,
    services: d.services,
    travellers: d.travellers,
    flights: d.flights,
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

  const ownerMatch = (t: Task) => !owner || (owner === "none" ? !t.ownerId : (owner === "me" ? user.id : owner) === t.ownerId);
  const byOwner = tasks.filter(ownerMatch);
  const bySide = side ? byOwner.filter((t) => TASK_SIDE[t.kind] === side) : byOwner;
  const shown = kind ? bySide.filter((t) => t.kind === kind) : bySide;
  // Margin bất thường không gắn hạn → nhóm riêng "Cần rà", không lẫn vào việc trong ngày
  const review = shown.filter((t) => TASK_SIDE[t.kind] === "review");
  const work = shown.filter((t) => TASK_SIDE[t.kind] !== "review");
  const urgent = work.filter((t) => t.urgency === 0);
  const todayList = work.filter((t) => t.urgency === 1);
  const later = work.filter((t) => t.urgency === 2);
  const counts = new Map<TaskKind, number>();
  for (const t of byOwner) counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1);
  const sides = (Object.keys(TASK_SIDE_LABEL) as TaskSide[]).map((x) => [x, [...counts].filter(([c]) => TASK_SIDE[c] === x)] as const).filter(([, cs]) => cs.length > 0);
  // Quản lý thấy việc của nhiều người → hiện người phụ trách + lọc theo người
  const owners = new Map<string, number>();
  for (const t of tasks) owners.set(t.ownerId ?? "none", (owners.get(t.ownerId ?? "none") ?? 0) + 1);
  const multiOwner = owners.size > 1 || (owners.size === 1 && !owners.has(user.id));
  const ownerName = (id?: string) => (!id ? "Chưa giao" : id === user.id ? "Tôi" : (users.get(id)?.name ?? "?"));
  const hello = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "long", day: "numeric", month: "numeric" }).format(new Date());
  const firstName = user.name.replace(/\(.*\)/, "").trim().split(/\s+/).at(-1);
  // Quản lý: vài số chính của tháng, bấm sang Tổng quan
  const pulse = can(user, "dashboard.company") || can(user, "dashboard.sales_team")
    ? (() => {
        const month = today.slice(0, 7);
        const mine = views.filter((v) => canSeeBooking(user, v.booking));
        const reqs = canViewRequests(user) ? d.requests.filter((r) => canSeeRequest(user, r)) : null;
        return {
          month,
          revenue: monthFigures(mine, month).revenueClosed,
          reqMonth: reqs?.filter((r) => r.receivedAt.startsWith(month)).length,
          reqToday: reqs?.filter((r) => r.receivedAt === today).length,
          receivable: mine.filter((v) => v.booking.status !== "CANCELLED").reduce((t, v) => t + Math.max(0, v.finance.receivable), 0),
        };
      })()
    : null;

  // D26: Kế toán / Quản lý — số khoản chờ ở từng tab Thu chi
  const cash = canManageFinance(user)
    ? await (async () => {
        const { requests } = await payRequestsData();
        const open = (st: string) => requests.filter((r) => r.status === st);
        const sum = (xs: { amount: number }[]) => xs.reduce((t, x) => t + x.amount, 0);
        const inc = d.finTxns.filter((t) => isAwaitingConfirm(t) && (t.kind === "CUSTOMER_IN" || t.kind === "CUSTOMER_REFUND"));
        return [
          { href: "/cash", label: "Tiền về chờ xác nhận", n: inc.length, total: sum(inc), overdue: 0 },
          { href: "/cash?tab=order", label: "Chờ lập lệnh", n: open("PENDING").length, total: sum(open("PENDING")), overdue: open("PENDING").filter((r) => r.dueDate && r.dueDate < today).length },
          { href: "/cash?tab=bank", label: "Chờ ngân hàng duyệt", n: open("ORDERED").length, total: sum(open("ORDERED")), overdue: open("ORDERED").filter((r) => r.dueDate && r.dueDate < today).length },
        ];
      })()
    : null;

  return (
    <>
      <PageHeader title="Hôm nay" />
      <PageBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Chào {firstName}</h1>
            <p className="text-sm text-muted-foreground first-letter:uppercase">
              {hello} · {tasks.length === 0 && mentions.length === 0 ? "không có việc nào đang chờ" : `${tasks.filter((t) => t.urgency === 0).length} việc gấp, ${tasks.length} việc cần xử lý${mentions.length ? `, ${mentions.length} tin nhắc bạn` : ""}`}
            </p>
          </div>
          {multiOwner && (
            <nav aria-label="Phạm vi" className="flex rounded-lg bg-muted p-0.5 text-sm">
              <Seg href={href({ u: "me" })} active={owner === "me"}>Việc của tôi</Seg>
              <Seg href={href({ u: undefined })} active={owner !== "me"}>Cả công ty</Seg>
            </nav>
          )}
        </div>
        {pulse && (
          <Link href="/overview" className="grid grid-cols-2 divide-x divide-y rounded-lg border bg-card transition-colors hover:bg-muted/30 sm:grid-cols-4 sm:divide-y-0">
            <Pulse label={`Doanh thu chốt · T${Number(pulse.month.slice(5))}`} value={moneyShort(pulse.revenue)} />
            {pulse.reqMonth !== undefined ? <Pulse label={`Request mới · T${Number(pulse.month.slice(5))}`} value={pulse.reqMonth} sub={`${pulse.reqToday} hôm nay`} /> : <span />}
            <Pulse label="Còn phải thu" value={<span className="text-amber-700">{moneyShort(pulse.receivable)}</span>} />
            <span className="flex items-center px-4 py-3 text-sm text-primary">Xem tổng quan tháng →</span>
          </Link>
        )}
        {cash && (
          <nav aria-label="Thu chi" className="grid gap-2 sm:grid-cols-3">
            {cash.map((c) => (
              <Link key={c.href} href={c.href} className="rounded-lg border bg-card px-3 py-2 transition-colors hover:bg-muted/40">
                <div className="text-xs text-muted-foreground">{c.label}</div>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <b className={cn("text-lg tabular-nums", c.n === 0 && "text-muted-foreground")}>{c.n}</b>
                  {c.n > 0 && <span className="text-xs text-muted-foreground tabular-nums">{moneyShort(c.total)}</span>}
                  {c.overdue > 0 && <span className="text-xs text-rose-700">{c.overdue} quá hạn</span>}
                </div>
              </Link>
            ))}
          </nav>
        )}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="min-w-0 space-y-3">
            {tasks.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <nav aria-label="Lọc việc" className="-mx-1 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto px-1 text-sm">
                  <Tab href={href({ k: undefined, s: undefined })} active={!kind && !side}>Tất cả <b>{byOwner.length}</b></Tab>
                  {sides.map(([x, cs], i) => (
                    <span key={x} className="contents">
                      {sides.length > 1 && <Link href={href({ s: side === x ? undefined : x, k: undefined })} aria-pressed={side === x} className={cn("shrink-0 px-1.5 text-xs whitespace-nowrap hover:underline", i > 0 && "ml-2 border-l pl-3", side === x ? "font-medium text-primary" : "text-muted-foreground")}>{TASK_SIDE_LABEL[x]}</Link>}
                      {cs.map(([c, n]) => (
                        <Tab key={c} href={href({ k: kind === c ? undefined : c })} active={kind === c}>{TASK_KIND_LABEL[c]} <b>{n}</b></Tab>
                      ))}
                    </span>
                  ))}
                </nav>
                <Button asChild size="sm" variant={grouped ? "secondary" : "outline"} className="shrink-0">
                  <Link href={href({ g: grouped ? undefined : "trip" })} aria-pressed={grouped}>Gộp theo chuyến</Link>
                </Button>
              </div>
            )}
            {multiOwner && owner !== "me" && owners.size > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-muted-foreground">Người</span>
                {[...owners].sort((a, b) => (a[0] === user.id ? -1 : b[0] === user.id ? 1 : b[1] - a[1])).map(([id, n]) => (
                  <Chip key={id} href={href({ u: owner === id ? undefined : id })} active={owner === id} warn={id === "none"}>
                    {ownerName(id === "none" ? undefined : id)} <b>{n}</b>
                  </Chip>
                ))}
              </div>
            )}
            {!kind && !side && !owner && newChatLeads > 0 && (
              <Link href="/leads" className="flex items-center gap-3 rounded-lg bg-muted px-3 py-2 text-sm transition-colors hover:bg-accent">
                <span className="flex-1"><b>{newChatLeads} tin mới ở Pancake chat</b>{leadScope === "MINE" ? " đang gán cho bạn" : " — tạo request, giao sales hoặc bỏ qua"}</span>
                <ChevronRight className="size-4 text-muted-foreground" />
              </Link>
            )}
            {!kind && !side && !owner && supAlerts.length > 0 && (
              <Link href="/suppliers#can-xu-ly" className="flex items-center gap-3 rounded-lg bg-muted px-3 py-2 text-sm transition-colors hover:bg-accent">
                <span className="flex-1"><b>Nhà cung cấp cần xử lý ({supCount})</b> — {[...supKinds].map(([k, n]) => `${ALERT_KIND_LABEL[k]} ${n}`).join(" · ")}</span>
                <ChevronRight className="size-4 text-muted-foreground" />
              </Link>
            )}
            {(kind || side || owner) && shown.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Không có việc nào khớp bộ lọc · <Link href={grouped ? "/?g=trip" : "/"} className="underline">Xem tất cả</Link>
              </p>
            )}
            {!kind && tasks.length === 0 && newChatLeads === 0 && supAlerts.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-12 text-center">
                <p className="font-medium">Không có việc nào đang chờ</p>
                <p className="text-sm text-muted-foreground">Xem <Link href="/pipeline" className="underline">Pipeline</Link> hoặc <Link href="/overview" className="underline">Tổng quan</Link>.</p>
              </div>
            )}
            {grouped ? (() => {
              const common = { today, grouped, owner: multiOwner ? ownerName : undefined };
              return (
                <>
                  <TaskSection title="Gấp" desc="Quá hạn hoặc cần làm ngay" tasks={urgent} {...common} />
                  <TaskSection title="Trong hôm nay" desc="Đến hạn hôm nay / cần xử lý" tasks={todayList} {...common} />
                  <TaskSection title="Sắp tới" desc="Chuẩn bị trước" tasks={later} {...common} />
                  <TaskSection title="Cần rà" desc="Không có hạn — kiểm tra lại khi rảnh (margin bất thường…)" tasks={review} {...common} />
                </>
              );
            })() : (
              <TaskTable tasks={[...urgent, ...todayList, ...later, ...review]} today={today} owner={multiOwner ? ownerName : undefined} />
            )}
          </div>

          <Card className="gap-3 self-start shadow-none ring-0 xl:sticky xl:top-18">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">Dành cho bạn<InfoTip>Đồng nghiệp @nhắc bạn, khách mở chương trình — chưa đọc</InfoTip></CardTitle>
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
                  <Link key={n.id} href={notificationHref(n)} className="block border-b py-2.5 text-sm transition-colors last:border-b-0 hover:bg-muted/50">
                    <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
                      <span>{n.kind === "SUPPLIER_REPLY" && !n.actorId ? <b className="text-foreground">Nhà cung cấp</b> : n.kind === "SUPPLIER_REPLY" ? <><b className="text-foreground">{actor?.name ?? "?"}</b> {actor && ROLE_LABEL[actor.role]}</> : INTERNAL_KINDS.has(n.kind) ? <><b className="text-foreground">{actor?.name ?? "?"}</b> {actor && ROLE_LABEL[actor.role]}</> : n.kind !== "MENTION" ? <b className="text-foreground">Khách hàng</b> : <><b className="text-foreground">{actor?.name ?? "?"}</b> {actor && ROLE_LABEL[actor.role]}</>}</span>
                      <time>{timeFmt.format(new Date(n.createdAt))}</time>
                    </div>
                    <div className="mt-0.5 text-xs font-medium">{bk?.customerName ?? trip?.customerName} <span className="font-mono text-muted-foreground">{bk?.code ?? trip?.code}</span></div>
                    {INTERNAL_KINDS.has(n.kind) ? (
                      <p className="mt-1">{n.text}</p>
                    ) : n.kind === "SUPPLIER_REPLY" ? (
                      <p className="mt-1">{n.text ?? "Nhà cung cấp đã trả lời yêu cầu đặt dịch vụ — xem Phiếu điều tour"}</p>
                    ) : n.kind === "QUOTE_CONFIRMED" ? (
                      <p className="mt-1">Khách đã <b>xác nhận</b> chương trình <b>RV{d.quotes.find((x) => x.id === n.quoteId)?.revision ?? ""}</b> — {bk ? "đặt làm revision chính nếu dùng bản này" : "liên hệ nhận cọc, chốt booking"}</p>
                    ) : n.kind === "QUOTE_VIEWED" ? (
                      <p className="mt-1">Khách đã mở chương trình <b>RV{d.quotes.find((x) => x.id === n.quoteId)?.revision ?? ""}</b>{bk ? "" : " — nên follow-up ngay"}</p>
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

function Seg({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return <Link href={href} aria-pressed={active} className={cn("rounded-md px-3 py-1 whitespace-nowrap transition-colors", active ? "bg-background font-medium shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>{children}</Link>;
}

function Tab({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} aria-pressed={active} className={cn("inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 whitespace-nowrap transition-colors [&_b]:font-normal [&_b]:text-muted-foreground", active ? "bg-background font-medium ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>
      {children}
    </Link>
  );
}

function Pulse({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold tabular-nums">{value}{sub && <span className="ml-1.5 text-xs font-normal text-muted-foreground">· {sub}</span>}</div>
    </div>
  );
}

/** Việc dạng bảng: Việc · Khách — booking · Chi tiết · Phụ trách · Hạn (màn hẹp: mỗi việc 1 khối) */
function TaskTable({ tasks, today, owner }: { tasks: Task[]; today: string; owner?: (id?: string) => string }) {
  if (tasks.length === 0) return null;
  const cols = owner ? "md:grid-cols-[7rem_10.5rem_minmax(0,1fr)_6.5rem_7.5rem]" : "md:grid-cols-[7rem_11rem_minmax(0,1fr)_7.5rem]";
  return (
    <div role="table" aria-label="Việc cần làm" className="text-sm">
      <div role="row" className={cn("hidden border-b px-3 py-2 text-xs text-muted-foreground md:grid md:gap-3", cols)}>
        <span role="columnheader">Việc</span><span role="columnheader">Khách · booking</span><span role="columnheader">Chi tiết</span>
        {owner && <span role="columnheader">Phụ trách</span>}<span role="columnheader" className="text-right">Hạn</span>
      </div>
      {tasks.map((t) => {
        const due = dueLabel(t.due, today);
        const [name, ...rest] = t.title.split(" · ");
        return (
          <div key={t.key} role="row" className="group relative border-b transition-colors hover:bg-muted/40">
            <Link href={t.href} className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-3 py-2.5 md:items-center [&>*]:max-md:col-span-2 [&>*:first-child]:max-md:col-span-1 [&>*:first-child]:max-md:col-start-1 [&>*:first-child]:max-md:row-start-1", cols)}>
              <span role="cell" className={cn("text-xs md:text-sm", t.urgency === 0 ? "font-medium text-rose-700" : TASK_SIDE[t.kind] === "review" ? "text-muted-foreground" : "text-amber-700")}>{TASK_KIND_LABEL[t.kind]}</span>
              <span role="cell" className="min-w-0">
                <span className="block truncate font-medium">{name}</span>
                {rest.length > 0 && <span className="block truncate font-mono text-xs text-muted-foreground">{rest.join(" · ")}</span>}
              </span>
              <span role="cell" className="min-w-0 text-muted-foreground">
                <span className="line-clamp-2">{t.detail}</span>
                {t.items && t.items.length > 0 && <span className="block truncate text-xs">{t.items.join(" · ")}</span>}
              </span>
              {owner && <span role="cell" className={cn("text-xs max-md:pr-16", t.ownerId ? "text-muted-foreground" : "text-amber-600")}>{owner(t.ownerId)}</span>}
              <span role="cell" className={cn("whitespace-nowrap text-xs max-md:col-span-1! max-md:col-start-2 max-md:row-start-1 max-md:text-right md:text-right md:text-sm", due?.tone === "red" ? "text-rose-600" : due?.tone === "amber" ? "text-amber-700" : "text-muted-foreground")}>
                {due && !NO_DUE_BADGE.includes(t.kind) ? due.text : t.due ? fmtDate(t.due) : "—"}
              </span>
            </Link>
            {t.kind === "follow_up" && <QuickFollowUp t={t} today={today} className="absolute right-2 bottom-2 md:bottom-auto md:top-1/2 md:right-[8.5rem] md:-translate-y-1/2" />}
          </div>
        );
      })}
    </div>
  );
}

function Chip({ href, active, warn, children }: { href: string; active?: boolean; warn?: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-pressed={!!active}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors [&_b]:font-normal [&_b]:text-muted-foreground",
        active ? "bg-background font-medium text-foreground ring-1 ring-foreground/20" : cn("hover:bg-muted", warn && "text-amber-700 dark:text-amber-300"),
      )}
    >
      {children}
    </Link>
  );
}

const NO_DUE_BADGE: TaskKind[] = ["review", "departing", "margin"];

function DueBadge({ t, today }: { t: Task; today: string }) {
  const due = dueLabel(t.due, today);
  if (!due || NO_DUE_BADGE.includes(t.kind)) return t.due ? <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline"><CalendarClock className="mr-1 inline size-3" />{fmtDate(t.due)}</span> : null;
  return <ToneBadge t={due.tone} className="shrink-0">{due.text}</ToneBadge>;
}

function TaskSection({ title, desc, tasks, today, grouped, owner }: { title: string; desc: string; tasks: Task[]; today: string; grouped: boolean; owner?: (id?: string) => string }) {
  if (tasks.length === 0) return null;
  // Gộp theo chuyến: giữ thứ tự việc gấp nhất của mỗi chuyến
  const groups: Task[][] = [];
  if (grouped) {
    const at = new Map<string, Task[]>();
    for (const t of tasks) {
      const g = t.tripId ? at.get(t.tripId) : undefined;
      if (g) g.push(t);
      else {
        const ng = [t];
        groups.push(ng);
        if (t.tripId) at.set(t.tripId, ng);
      }
    }
  } else groups.push(...tasks.map((t) => [t]));
  return (
    <section className="space-y-1">
      <h2 className="flex items-center gap-1 text-sm font-semibold">{title} <span className="font-normal text-muted-foreground">{tasks.length}</span><InfoTip>{desc}</InfoTip></h2>
      <div>
        <ul className="divide-y border-y">
          {groups.map((g) => {
            const t = g[0];
            if (g.length > 1) {
              return (
                <li key={`g-${t.key}`} className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-x-2 text-sm">
                    <Link href={t.href.replace(/\/(ops|follow-up|travellers)$/, "")} className="font-medium hover:underline">{t.title}</Link>
                    <span className="text-xs text-muted-foreground">{g.length} việc</span>
                    {owner && <span className="ml-auto text-xs text-muted-foreground">{owner(t.ownerId)}</span>}
                  </div>
                  <ul className="mt-1 space-y-1">
                    {g.map((x) => {
                      return (
                        <li key={x.key} className="flex items-center gap-2">
                          <Link href={x.href} className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-muted/50">
                            <span className="shrink-0 text-xs text-muted-foreground">{TASK_KIND_LABEL[x.kind]}</span>
                            <span className="min-w-0 flex-1 truncate text-muted-foreground">{x.detail}{x.items?.length ? `: ${x.items.join(", ").toLowerCase()}` : ""}</span>
                            <DueBadge t={x} today={today} />
                          </Link>
                          <QuickFollowUp t={x} today={today} />
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            }
            return (
              <li key={t.key} className="flex items-center rounded-md transition-colors hover:bg-muted/50">
                <Link href={t.href} className="group flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 text-sm">
                      <span className="text-xs text-muted-foreground">{TASK_KIND_LABEL[t.kind]}</span>
                      <span className="min-w-0 max-w-full truncate font-medium">{t.title}</span>
                    </div>
                    <div className="line-clamp-2 text-sm text-muted-foreground sm:line-clamp-1">{t.detail}</div>
                    {t.items && t.items.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {t.items.map((i) => <span key={i} className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{i}</span>)}
                      </div>
                    )}
                  </div>
                  {owner && <span className={cn("hidden shrink-0 text-xs sm:inline", t.ownerId ? "text-muted-foreground" : "text-amber-600")}>{owner(t.ownerId)}</span>}
                  <DueBadge t={t} today={today} />
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </Link>
                <QuickFollowUp t={t} today={today} className="mr-2" />
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/** Ghi follow-up ngay từ Hôm nay (không phải mở request) */
function QuickFollowUp({ t, today, className }: { t: Task; today: string; className?: string }) {
  if (t.kind !== "follow_up" || !t.requestId) return null;
  return (
    <span className={cn("shrink-0", className)}>
      <FollowUpDialog requestId={t.requestId} title={t.title} today={today} streak={t.noReplyStreak} leadHref={leadUrl({ id: t.requestId })} />
    </span>
  );
}
