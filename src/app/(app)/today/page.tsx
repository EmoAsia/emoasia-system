import { payRequestsData } from "@/lib/data/payment-requests";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import { InfoTip } from "@/components/info-tip";
import { quotesEnabled } from "@/lib/features";
import Link from "next/link";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { NoteBody } from "@/components/note-body";
import { PageBody, PageHeader } from "@/components/page-header";
import { ListBox, Metric, MetricRow, Section, chipCls } from "@/components/lean";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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
import { MarkAllReadButton } from "../notifications/mark-read-button";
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
    return q ? `/today?${q}` : "/today";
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

  const overdue = work.filter((t) => t.due && t.due < today && !NO_DUE_BADGE.includes(t.kind)).length;
  const kindUrgent = new Set(byOwner.filter((t) => t.urgency === 0).map((t) => t.kind));
  const kindChips = sides.filter(([x]) => !side || x === side).flatMap(([, cs]) => cs);
  const filtered = !!(kind || side || owner);
  const filterLabel = [owner ? `Người: ${owner === "me" ? "Tôi" : ownerName(owner === "none" ? undefined : owner)}` : multiOwner ? "Người: tất cả" : null, side ? TASK_SIDE_LABEL[side] : null].filter(Boolean).join(" · ") || "Lọc";
  const ownerFn = multiOwner ? ownerName : undefined;
  /** Dòng phụ ở nhóm Hôm nay (không phải việc trong danh sách): chat Pancake mới, NCC cần xử lý */
  const extras: Extra[] = filtered ? [] : [
    ...(newChatLeads > 0 ? [{ key: "chat", kind: "Chat", who: `${newChatLeads} tin mới ở Pancake chat`, sub: leadScope === "MINE" ? "đang gán cho bạn" : undefined, detail: "Tạo request, giao sales hoặc bỏ qua", href: "/leads" }] : []),
    ...(supAlerts.length > 0 ? [{ key: "ncc", kind: "Nhà cung cấp", who: `${supCount} NCC cần xử lý`, detail: [...supKinds].map(([k, n]) => `${ALERT_KIND_LABEL[k]} ${n}`).join(" · "), href: "/suppliers#can-xu-ly" }] : []),
  ];

  return (
    <>
      <PageHeader title="Hôm nay" />
      <PageBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">Chào {firstName}</h1>
            <p className="text-sm text-muted-foreground first-letter:uppercase">
              {hello}
              {tasks.length === 0 && mentions.length === 0 ? " · không có việc nào đang chờ" : (
                <>
                  {overdue > 0 && <> · <b className="font-semibold text-rose-600">{overdue} quá hạn</b></>}
                  {urgent.length > 0 && <> · {urgent.length} gấp</>}
                  {todayList.length > 0 && <> · {todayList.length} hôm nay</>}
                  {later.length > 0 && <> · {later.length} sắp tới</>}
                  {mentions.length > 0 && <> · {mentions.length} tin nhắc bạn</>}
                </>
              )}
            </p>
          </div>
          {multiOwner && (
            <nav aria-label="Phạm vi" className="inline-flex rounded-lg bg-muted p-0.5">
              <SegLink href={href({ u: "me" })} active={owner === "me"}>Việc của tôi</SegLink>
              <SegLink href={href({ u: undefined })} active={owner !== "me"}>Cả công ty</SegLink>
            </nav>
          )}
        </div>
        {(pulse || cash) && (
          <MetricRow>
            {pulse && <Metric href="/overview" label={`Doanh thu chốt · T${Number(pulse.month.slice(5))}`} value={moneyShort(pulse.revenue)} />}
            {pulse && pulse.reqMonth !== undefined && <Metric href="/overview" label={`Request mới · T${Number(pulse.month.slice(5))}`} value={pulse.reqMonth} hint={`${pulse.reqToday} hôm nay`} />}
            {pulse && <Metric href="/overview" label="Còn phải thu" value={moneyShort(pulse.receivable)} tone="warn" />}
            {cash?.map((c) => (
              <Metric key={c.href} href={c.href} label={c.label} value={c.n} tone={c.overdue > 0 ? "bad" : undefined}
                hint={c.n > 0 ? <>{moneyShort(c.total)}{c.overdue > 0 && <span className="text-rose-600"> · {c.overdue} quá hạn</span>}</> : undefined} />
            ))}
          </MetricRow>
        )}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-5 xl:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="min-w-0 space-y-3">
            {(tasks.length > 0 || filtered) && (
              <div className="flex items-start gap-2">
                <nav aria-label="Lọc việc" className="-mx-1 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-1 max-md:pb-1 md:flex-wrap md:overflow-visible">
                  <Link href={href({ k: undefined, s: undefined })} aria-pressed={!kind && !side} className={chipCls(!kind && !side)}>Tất cả <b>{bySide.length}</b></Link>
                  {kindChips.map(([c, n]) => (
                    <Link key={c} href={href({ k: kind === c ? undefined : c })} aria-pressed={kind === c} className={chipCls(kind === c, kindUrgent.has(c))}>{TASK_KIND_LABEL[c]} <b>{n}</b></Link>
                  ))}
                </nav>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" className={cn("shrink-0", (side || (owner && owner !== "me") || grouped) && "border-primary text-primary")}>
                      <span className="max-w-40 truncate">{filterLabel}</span><ChevronDown />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="max-h-[70vh] w-60 overflow-y-auto">
                    {sides.length > 1 && (
                      <>
                        <DropdownMenuLabel>Mảng</DropdownMenuLabel>
                        <MenuLink href={href({ s: undefined, k: undefined })} on={!side}>Tất cả</MenuLink>
                        {sides.map(([x, cs]) => (
                          <MenuLink key={x} href={href({ s: side === x ? undefined : x, k: undefined })} on={side === x} n={cs.reduce((t, [, n]) => t + n, 0)}>{TASK_SIDE_LABEL[x]}</MenuLink>
                        ))}
                        <DropdownMenuSeparator />
                      </>
                    )}
                    {multiOwner && owners.size > 1 && (
                      <>
                        <DropdownMenuLabel>Người</DropdownMenuLabel>
                        <MenuLink href={href({ u: undefined })} on={!owner}>Tất cả</MenuLink>
                        {[...owners].sort((a, b) => (a[0] === user.id ? -1 : b[0] === user.id ? 1 : b[1] - a[1])).map(([id, n]) => (
                          <MenuLink key={id} href={href({ u: owner === id ? undefined : id })} on={owner === id || (id === user.id && owner === "me")} n={n} warn={id === "none"}>
                            {ownerName(id === "none" ? undefined : id)}
                          </MenuLink>
                        ))}
                        <DropdownMenuSeparator />
                      </>
                    )}
                    <MenuLink href={href({ g: grouped ? undefined : "trip" })} on={grouped}>Gộp theo chuyến</MenuLink>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
            {filtered && shown.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Không có việc nào khớp bộ lọc · <Link href={grouped ? "/today?g=trip" : "/today"} className="underline">Xem tất cả</Link>
              </p>
            )}
            {!kind && tasks.length === 0 && newChatLeads === 0 && supAlerts.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-12 text-center">
                <p className="font-medium">Không có việc nào đang chờ</p>
                <p className="text-sm text-muted-foreground">Xem <Link href="/pipeline" className="underline">Pipeline</Link> hoặc <Link href="/overview" className="underline">Tổng quan</Link>.</p>
              </div>
            )}
            {(shown.length > 0 || extras.length > 0) && (
              <ListBox>
                <TaskGroup title="Gấp" desc="Quá hạn hoặc cần làm ngay" tone="red" tasks={urgent} today={today} grouped={grouped} owner={ownerFn} meId={user.id} />
                <TaskGroup title="Hôm nay" desc="Đến hạn hôm nay / cần xử lý" tasks={todayList} extras={extras} today={today} grouped={grouped} owner={ownerFn} meId={user.id} />
                <TaskGroup title="Sắp tới" desc="Chuẩn bị trước" tasks={later} today={today} grouped={grouped} owner={ownerFn} meId={user.id} />
                <TaskGroup title="Cần rà" desc="Không có hạn — kiểm tra lại khi rảnh (margin bất thường…)" tasks={review} today={today} grouped={grouped} owner={ownerFn} meId={user.id} />
              </ListBox>
            )}
          </div>

          <aside className="self-start xl:sticky xl:top-18">
            <Section title="Dành cho bạn" count={mentions.length || undefined} info="Đồng nghiệp @nhắc bạn, khách mở chương trình — chưa đọc" action={mentions.length > 0 ? <MarkAllReadButton /> : undefined}>
              <ListBox>
                {mentions.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">Không có tin mới.</p>}
                {mentions.map((n) => {
                  const actor = n.actorId ? users.get(n.actorId) : undefined;
                  const trip = n.requestId ? d.requests.find((r) => r.id === n.requestId) : undefined;
                  const bk = n.bookingId ? d.bookings.find((b) => b.id === n.bookingId) : undefined;
                  return (
                    <Link key={n.id} href={notificationHref(n)} className="block border-b px-4 py-2.5 text-sm transition-colors hover:bg-muted/40">
                      <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
                        <span className="min-w-0 truncate">{n.kind === "SUPPLIER_REPLY" && !n.actorId ? <b className="font-medium text-foreground">Nhà cung cấp</b> : n.kind === "SUPPLIER_REPLY" || INTERNAL_KINDS.has(n.kind) || n.kind === "MENTION" ? <><b className="font-medium text-foreground">{actor?.name ?? "?"}</b> {actor && ROLE_LABEL[actor.role]}</> : <b className="font-medium text-foreground">Khách hàng</b>}</span>
                        <time className="shrink-0 tabular-nums">{timeFmt.format(new Date(n.createdAt))}</time>
                      </div>
                      <div className="mt-0.5 truncate text-xs font-medium">{bk?.customerName ?? trip?.customerName} <span className="font-mono font-normal text-muted-foreground">{bk?.code ?? trip?.code}</span></div>
                      {INTERNAL_KINDS.has(n.kind) ? (
                        <p className="mt-1 line-clamp-3">{n.text}</p>
                      ) : n.kind === "SUPPLIER_REPLY" ? (
                        <p className="mt-1 line-clamp-3">{n.text ?? "Nhà cung cấp đã trả lời yêu cầu đặt dịch vụ — xem Phiếu điều tour"}</p>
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
                <Link href="/notifications" className="flex items-center justify-center gap-1 px-4 py-2 text-sm text-primary hover:bg-muted/40">Tất cả thông báo <ChevronRight className="size-4" /></Link>
              </ListBox>
            </Section>
          </aside>
        </div>
      </PageBody>
    </>
  );
}

function SegLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return <Link href={href} aria-pressed={active} className={cn("rounded-md px-3 py-1 text-sm font-medium whitespace-nowrap transition-colors", active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{children}</Link>;
}

function MenuLink({ href, on, n, warn, children }: { href: string; on?: boolean; n?: number; warn?: boolean; children: React.ReactNode }) {
  return (
    <DropdownMenuItem asChild>
      <Link href={href} aria-current={on || undefined} className={cn(warn && "text-amber-700")}>
        <Check className={cn("size-4", !on && "invisible")} />
        <span className="flex-1 truncate">{children}</span>
        {n != null && <span className="text-xs text-muted-foreground tabular-nums">{n}</span>}
      </Link>
    </DropdownMenuItem>
  );
}

const NO_DUE_BADGE: TaskKind[] = ["review", "departing", "margin"];

type Extra = { key: string; kind: string; who: string; sub?: string; detail: string; href: string };

const initials = (name: string) => name.replace(/\(.*\)/, "").trim().split(/\s+/).filter(Boolean).slice(-2).map((w) => w[0]).join("").toUpperCase();

function OwnerAvatar({ id, name, me }: { id?: string; name: string; me: boolean }) {
  return (
    <span title={name} aria-label={`Phụ trách: ${name}`} className={cn("inline-flex size-7 items-center justify-center rounded-full text-[11px] font-semibold", !id ? "bg-amber-50 text-amber-700" : me ? "bg-gold text-primary" : "bg-sky-50 text-sky-800")}>
      {id ? initials(name) : "?"}
    </span>
  );
}

/** Nhóm việc (Gấp / Hôm nay / Sắp tới / Cần rà) trong một khung danh sách — tiêu đề nhóm + dòng việc */
function TaskGroup({ title, desc, tone, tasks, extras = [], today, grouped, owner, meId }: {
  title: string; desc: string; tone?: "red"; tasks: Task[]; extras?: Extra[]; today: string; grouped: boolean; owner?: (id?: string) => string; meId: string;
}) {
  if (tasks.length === 0 && extras.length === 0) return null;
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
  const hasAction = tasks.some((t) => t.kind === "follow_up" && t.requestId);
  const cols = cn("md:grid-cols-[7rem_minmax(0,11rem)_minmax(0,1fr)_7rem]", owner && "md:grid-cols-[7rem_minmax(0,11rem)_minmax(0,1fr)_1.75rem_7rem]");
  return (
    <div role="rowgroup" aria-label={title} className="border-t first:border-t-0">
      <div className={cn("flex items-center gap-1 px-4 py-1.5 text-xs font-semibold tracking-wide uppercase", tone === "red" ? "bg-rose-50 text-rose-700" : "bg-muted/60 text-muted-foreground")}>
        {title} · {tasks.length + extras.length}<InfoTip>{desc}</InfoTip>
      </div>
      {extras.map((x) => (
        <Row key={x.key} href={x.href} cols={cols} hasAction={hasAction}
          kind={<span className="font-medium">{x.kind}</span>}
          who={<><span className="block truncate font-medium">{x.who}</span>{x.sub && <span className="block truncate text-xs text-muted-foreground">{x.sub}</span>}</>}
          detail={<span className="line-clamp-2">{x.detail}</span>}
          owner={owner ? <span /> : undefined}
          due={<span className="text-muted-foreground">Hôm nay</span>} />
      ))}
      {groups.flatMap((g) => g.map((t, i) => {
        const due = dueLabel(t.due, today);
        const [name, ...rest] = t.title.split(" · ");
        const who = owner?.(t.ownerId);
        const first = i === 0;
        return (
          <Row key={t.key} href={t.href} cols={cols} hasAction={hasAction} nested={!first}
            kind={<span className={cn(t.urgency === 0 ? "font-medium text-rose-700" : TASK_SIDE[t.kind] === "review" ? "text-muted-foreground" : "font-medium")}>{TASK_KIND_LABEL[t.kind]}</span>}
            who={first ? (
              <>
                <span className="block truncate font-medium">{name}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {rest.join(" · ")}{g.length > 1 && <span className="font-sans">{rest.length ? " · " : ""}{g.length} việc</span>}
                  {who && <span className="font-sans md:hidden">{rest.length || g.length > 1 ? " · " : ""}{who}</span>}
                </span>
              </>
            ) : <span className="text-xs text-muted-foreground max-md:hidden">↳</span>}
            detail={<><span className="line-clamp-2">{t.detail}</span>{t.items && t.items.length > 0 && <span className="block truncate text-xs">{t.items.join(" · ")}</span>}</>}
            owner={owner ? (first ? <OwnerAvatar id={t.ownerId} name={who ?? ""} me={t.ownerId === meId} /> : <span />) : undefined}
            due={<span className={due?.tone === "red" ? "text-rose-600" : due?.tone === "amber" ? "text-amber-700" : "text-muted-foreground"}>{due && !NO_DUE_BADGE.includes(t.kind) ? due.text : t.due ? fmtDate(t.due) : "—"}</span>}
            action={<QuickFollowUp t={t} today={today} />} />
        );
      }))}
    </div>
  );
}

/** Một dòng việc: Việc · Khách — booking · Chi tiết · (Phụ trách) · Hạn · nút làm luôn. Màn hẹp: việc + hạn trên cùng, rồi khách, chi tiết */
function Row({ href, cols, kind, who, detail, owner, due, action, hasAction, nested }: {
  href: string; cols: string; kind: React.ReactNode; who: React.ReactNode; detail: React.ReactNode; owner?: React.ReactNode; due: React.ReactNode; action?: React.ReactNode; hasAction: boolean; nested?: boolean;
}) {
  return (
    <div role="row" className={cn("flex items-center border-t transition-colors hover:bg-muted/40", nested && "border-dashed")}>
      <Link href={href} className={cn("grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm md:items-center", cols)}>
        <span role="cell" className="text-xs md:text-sm">{kind}</span>
        <span role="cell" className="min-w-0 max-md:col-span-2">{who}</span>
        <span role="cell" className="min-w-0 text-muted-foreground max-md:col-span-2">{detail}</span>
        {owner && <span role="cell" className="max-md:hidden">{owner}</span>}
        <span role="cell" className="text-xs whitespace-nowrap max-md:col-start-2 max-md:row-start-1 md:text-right md:text-sm">{due}</span>
      </Link>
      {hasAction && <span className="w-24 shrink-0 pr-3 text-right max-md:w-auto max-md:empty:hidden">{action}</span>}
    </div>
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
