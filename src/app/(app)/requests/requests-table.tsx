"use client";

import { channelFilterOptions, channelFilterValues, channelTag, type Channel, type Partner } from "@/lib/domain/channel";
import { ChannelTag } from "@/components/channel-tag";
import { ContactButtons } from "@/components/contact";
import { FollowUpDialog } from "@/components/follow-up-form";
import { FollowedUpButton, PriorityStar, ReschedulePopover } from "@/components/follow-up-quick";
import { RequestBulkBar } from "@/components/request-bulk-bar";

import Link from "next/link";
import { useCallback, useMemo } from "react";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import { BulkAssign } from "@/components/bulk-assign";
import { assignRequestSales } from "@/app/actions/requests";
import { DataTable, type QuickFilter, type RowGroup, type TodoItem } from "@/components/data-table";
import { ListTabs, OtherTabHits, useListTab } from "@/components/list-tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { HOLD_REQUEST_LABEL } from "@/lib/domain/booking-state";
import { RequestStatusBadge } from "@/components/status-badge";
import { useRun } from "@/components/use-run";
import { diffDays, fmtDate } from "@/lib/domain/dates";
import { COLD_DAYS, FOLLOW_UP_STATE_LABEL, followUpDue, followUpState, isCold } from "@/lib/domain/follow-up";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { LOST_CODES, LOST_LABEL, lostText, type LostCode } from "@/lib/domain/lost";
import { paxText } from "@/lib/domain/pax-range";
import { QUOTE_STATE_LABEL, type QuoteState } from "@/lib/domain/quote";
import { DUE_GROUP_LABEL, DUE_GROUPS, dueGroup, dueOrder, isOpenRequest as OPEN, isQuoted, isWon, nextAction } from "@/lib/domain/request-list";
import { leadUrl } from "@/lib/trip-nav";
import { REQUEST_STATUSES, type RequestStatus } from "@/lib/domain/types";

export interface RequestRow {
  id: string;
  /** Trang chuyến đi: lead → /requests/<id>, đã chốt → /bookings/<id> */
  href: string;
  code: string;
  customerName: string;
  salesId: string;
  salesName: string;
  receivedAt: string;
  travel: string;
  travelIsDate: boolean;
  /** Thời gian đi khách ghi tự do — gợi ý hẹn follow-up */
  travelText: string;
  pax: number | null;
  paxMax: number | null;
  days: number | null;
  /** Notes của khách */
  route: string;
  /** Tour mẫu đã chọn ở ô Ref package */
  tourId: string;
  tour: string;
  /** Chữ tự do ở ô Ref package (vd. 5D4N) */
  refPackage: string;
  source: string;
  channel: Channel;
  partnerId: string;
  /** Tên đại lý */
  partner: string;
  /** Ads ID quảng cáo Facebook (từ Pancake) */
  adId: string;
  status: RequestStatus;
  nextFollowUpAt: string;
  followUps: number;
  /** Ngày ghi follow-up gần nhất */
  lastFollowUpAt: string;
  phone: string;
  email: string;
  /** HIDDEN: người xem không thấy báo giá / module báo giá tắt */
  quoteState: QuoteState | "HIDDEN";
  quoteId: string;
  /** Bản chính để hiện: khách xác nhận › đã gửi mới nhất › nháp mới nhất (0 = chưa có) */
  quoteRev: number;
  /** Giá / khách (USD) của bản đã gửi */
  quoteUsd: number;
  quoteSentAt: string;
  quoteViews: number;
  /** Đã tạo link cho khách */
  quoteShared: boolean;
  /** Bản nháp mới hơn bản đã gửi */
  quoteDraftRev: number;
  priority: boolean;
  lostCode: LostCode | "";
  lostReason: string;
  lostAt: string;
  bookingId: string;
  bookingNo: string;
  bookingCode: string;
  bookingCancelled: boolean;
  /** Booking đang giữ chỗ: hạn giữ ("" = không) */
  holdUntil: string;
  /** Ghi follow-up nhanh từ danh sách (request còn mở, người xem sửa được) */
  canFollowUp: boolean;
  /** Chia sales ngay trên dòng (có quyền chia, request chưa chốt) */
  canAssign: boolean;
  noReplyStreak: number;
}

const searchText = (r: RequestRow) => `${r.customerName} ${r.code} ${r.phone} ${r.email} ${r.route} ${r.bookingNo} ${r.bookingCode} ${r.adId} ${r.partner} ${r.tour} ${r.refPackage}`;
const dm = (d: string) => fmtDate(d).slice(0, 5);

const TABS = [
  { id: "open", label: "Đang mở" },
  { id: "today", label: "Nhận hôm nay" },
  { id: "star", label: "Ưu tiên" },
  { id: "won", label: "Đã chốt" },
  { id: "lost", label: "Không chốt" },
  { id: "all", label: "Tất cả" },
] as const;
type TabKey = (typeof TABS)[number]["id"];
const TAB_TEST: Record<TabKey, (r: RequestRow, today: string) => boolean> = {
  open: OPEN,
  // Mọi trạng thái: request nhận hôm nay mà đã chốt / đóng ngay vẫn tính
  today: (r, today) => r.receivedAt === today,
  star: (r) => r.priority && OPEN(r),
  won: (r) => r.status === "WON",
  lost: (r) => r.status === "LOST",
  all: () => true,
};

const inTab = (r: RequestRow, t: TabKey, today: string) => TAB_TEST[t](r, today);
/** Tab gộp mọi trạng thái: hiện cả cột Trạng thái lẫn Booking */
const mixed = (t: TabKey) => t === "all" || t === "today";

/** Lọc theo cột có thể trống: "none" = dòng chưa có giá trị */
const orNone = (of: (r: RequestRow) => string): FilterFn<RequestRow> => (row, _id, v) => !v || v === "__all" || (of(row.original) || "none") === v;

function quickFilters(today: string): QuickFilter<RequestRow>[] {
  return [
    { key: "unassigned", label: "Chưa chia sales", test: (r) => !r.salesId && OPEN(r) },
    { key: "new", label: "Chưa liên hệ", test: (r) => r.status === "NEW" },
    { key: "fu_overdue", label: "Follow-up quá hạn", test: (r) => followUpState(r, today) === "OVERDUE" },
    { key: "fu_today", label: "Follow-up hôm nay", test: (r) => followUpState(r, today) === "TODAY" },
    { key: "fu_none", label: "Chưa hẹn follow-up", test: (r) => followUpState(r, today) === "UNSCHEDULED" },
    // Link từ Dashboard / Tổng quan (?quick=fu_due): quá hạn + hôm nay + chưa hẹn
    { key: "fu_due", label: "Follow-up đến hạn", test: (r) => followUpDue(r, today) },
    { key: "quote_wait", label: "Báo giá chờ khách", test: (r) => OPEN(r) && (r.quoteState === "SENT" || r.quoteState === "VIEWED") },
    { key: "hold", label: HOLD_REQUEST_LABEL, test: (r) => !!r.holdUntil },
    // Link từ phễu ở Tổng quan: chốt mà booking không huỷ
    { key: "won", label: "Chốt, không tính booking huỷ", test: isWon },
    { key: "past", label: "Đã qua ngày đến", test: (r) => OPEN(r) && r.travelIsDate && r.travel < today },
    { key: "cold", label: `Nguội trên ${COLD_DAYS} ngày`, test: (r) => OPEN(r) && isCold(r, today) },
  ];
}

const initials = (name: string) => {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
};

/** Ô Sales trên dòng: avatar + tên; người có quyền chia bấm để chia / đổi sales */
function SalesCell({ r, options }: { r: RequestRow; options: { value: string; label: string }[] }) {
  const [pending, start] = useRun();
  const who = r.salesId ? (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-sky-100 text-[11px] font-semibold text-sky-800">{initials(r.salesName)}</span>
      <span className="text-[13px]">{r.salesName}</span>
    </span>
  ) : null;
  if (!r.canAssign) return who ?? <span className="text-xs text-amber-700">Chưa chia</span>;
  const pick = (id: string | null) =>
    start(async () => {
      const res = await assignRequestSales(r.id, id);
      if (res.error) toast.error(res.error);
      else if (res.notice) toast.warning(`Đã chia sales. ${res.notice}`);
      else toast.success("Đã chia sales");
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {r.salesId ? (
          <button type="button" disabled={pending} aria-label={`Đổi sales: ${r.salesName}`} className="rounded-md text-left hover:opacity-80 disabled:opacity-50">{who}</button>
        ) : (
          <button type="button" disabled={pending} aria-label={`Chia sales: ${r.customerName}`} className="inline-flex h-7 items-center gap-1 rounded-md border border-dashed border-amber-400 bg-amber-50 px-2 text-xs font-medium whitespace-nowrap text-amber-700 hover:bg-amber-100 disabled:opacity-50">
            Chia sales <ChevronDown className="size-3" />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-52 overflow-y-auto">
        {options.map((o) => (
          <DropdownMenuItem key={o.value} onSelect={() => pick(o.value)} className={cn(o.value === r.salesId && "font-semibold")}>{o.label}</DropdownMenuItem>
        ))}
        {r.salesId && <DropdownMenuItem onSelect={() => pick(null)} className="text-muted-foreground">— Bỏ chia —</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Việc "Cần xử lý" (nút xổ bên phải dòng lọc): số theo từng lọc nhanh */
function todoItems({ rows, today, showSales, showQuotes }: { rows: RequestRow[]; today: string; showSales: boolean; showQuotes: boolean }): TodoItem[] {
  const q = Object.fromEntries(quickFilters(today).map((f) => [f.key, rows.filter(f.test)]));
  const ageU = diffDays(q.unassigned.reduce((m, r) => (r.receivedAt < m ? r.receivedAt : m), today), today);
  const unopened = q.quote_wait.filter((r) => r.quoteShared && r.quoteViews === 0).length;
  const out: TodoItem[] = [];
  const chip = (key: string, label: string, tone: "warn" | "bad" | undefined, hint?: string) => {
    out.push({ key, label, count: q[key].length, tone, hint });
  };
  if (showSales) chip("unassigned", "Chưa chia sales", "warn", ageU > 0 ? `cũ nhất ${ageU} ngày` : "nhận hôm nay");
  chip("new", "Chưa liên hệ", "warn");
  chip("fu_overdue", "Follow-up quá hạn", "bad");
  chip("fu_today", "Follow-up hôm nay", "warn");
  chip("fu_none", "Chưa hẹn follow-up", "warn");
  if (showQuotes) chip("quote_wait", "Báo giá chờ khách", undefined, unopened ? `${unopened} chưa mở link` : undefined);
  if (q.hold.length) chip("hold", HOLD_REQUEST_LABEL, "warn");
  chip("past", "Đã qua ngày đến", undefined);
  chip("cold", `Nguội trên ${COLD_DAYS} ngày`, undefined, "không ai liên hệ lại");
  return out;
}

/** Số lần follow-up: số + chấm (tối đa 4), ngày gần nhất, cảnh báo khách chưa phản hồi */
function FollowUpCell({ r }: { r: RequestRow }) {
  return (
    <div className="whitespace-nowrap">
      <div className="flex items-center gap-2">
        <b className={cn("tabular-nums", r.noReplyStreak >= 2 && "text-rose-700")}>{r.followUps}</b>
        <span className="flex gap-0.5" aria-hidden>
          {Array.from({ length: 4 }, (_, i) => (
            <i key={i} className={cn("size-2 rounded-full border", i < r.followUps ? "border-primary bg-primary" : "bg-muted")} />
          ))}
        </span>
      </div>
      <div className="text-xs text-muted-foreground">{r.lastFollowUpAt ? `gần nhất ${dm(r.lastFollowUpAt)}` : "chưa follow-up"}</div>
      {r.noReplyStreak >= 2 && <div className="text-xs text-rose-700">{r.noReplyStreak} lần chưa phản hồi</div>}
    </div>
  );
}

/** Việc tiếp + hạn (bấm hạn để dời hẹn), dưới là hai cách ghi: một lần bấm / mở form */
function NextCell({ r, today, canMessage }: { r: RequestRow; today: string; canMessage: boolean }) {
  const n = nextAction(r, today);
  if (!n) return r.status === "LOST" ? <LostCell r={r} /> : <span className="text-muted-foreground">—</span>;
  const cls = cn("font-medium whitespace-nowrap", n.tone === "red" && "text-rose-700", n.tone === "amber" && "text-amber-700");
  if (!r.canFollowUp) return <span className={cls}>{n.label} · {n.due}</span>;
  return (
    <div className="space-y-1">
      <ReschedulePopover requestId={r.id} name={r.customerName} value={r.nextFollowUpAt} today={today} className={cls}>{n.label} · {n.due}</ReschedulePopover>
      <div className="flex items-center gap-1">
        <FollowedUpButton requestId={r.id} name={r.customerName} first={r.status === "NEW"} />
        <FollowUpDialog
          requestId={r.id}
          title={r.code ? `${r.customerName} · ${r.code}` : r.customerName}
          today={today}
          quoted={isQuoted(r) || r.status === "FOLLOW_UP"}
          streak={r.noReplyStreak}
          travelStart={r.travelIsDate ? r.travel : undefined}
          travelDateText={r.travelText}
          contact={canMessage ? { phone: r.phone, email: r.email, name: r.customerName } : undefined}
          leadHref={`/requests/${r.id}`}
          booking={r.bookingId ? { href: `/bookings/${r.bookingId}`, holding: !!r.holdUntil } : undefined}
        />
      </div>
    </div>
  );
}

/** Notes của khách: tối đa 2 dòng, rê chuột đọc hết (giữ xuống dòng) */
function NotesCell({ text }: { text: string }) {
  if (!text) return <span className="text-muted-foreground">—</span>;
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild><div className="line-clamp-2 w-52 text-xs whitespace-normal">{text}</div></TooltipTrigger>
        <TooltipContent className="block max-h-80 max-w-md overflow-y-auto text-[13px] leading-relaxed break-words whitespace-pre-line">{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Ref package: tên tour mẫu, dưới là chữ tự do; chưa chọn tour thì chỉ có chữ tự do */
function PackageCell({ r, link }: { r: RequestRow; link: boolean }) {
  const text = r.tour || r.refPackage;
  if (!text) return <span className="text-muted-foreground">—</span>;
  const cls = "line-clamp-2 whitespace-normal";
  return (
    <div className="w-44" title={[r.tour, r.refPackage].filter(Boolean).join(" · ")}>
      {r.tour && link ? <Link href={`/tours/${r.tourId}`} className={cn(cls, "hover:underline")}>{r.tour}</Link> : <div className={cls}>{text}</div>}
      {r.tour && r.refPackage && r.refPackage !== r.tour && <div className="truncate text-xs text-muted-foreground">{r.refPackage}</div>}
    </div>
  );
}

function LostCell({ r }: { r: RequestRow }) {
  return (
    <div className="w-44 sm:w-56">
      <div className="truncate" title={lostText(r)}>{lostText(r) || "—"}</div>
      {r.lostAt && <div className="text-xs text-muted-foreground">{fmtDate(r.lostAt)}</div>}
    </div>
  );
}

/** Thẻ request trên điện thoại: khách · việc tiếp + hạn · nhu cầu · báo giá; ghi follow-up / chia sales ngay trên thẻ */
function RequestCard({ r, today, showSales, showQuotes, canMessage, salesOptions }: { r: RequestRow; today: string; showSales: boolean; showQuotes: boolean; canMessage: boolean; salesOptions: { value: string; label: string }[] }) {
  const travel = r.travel ? (r.travelIsDate ? fmtDate(r.travel) : r.travel) : "";
  const quote = showQuotes && r.quoteId
    ? `RV${r.quoteRev}${r.quoteState === "DRAFT" ? " nháp" : r.quoteUsd ? ` · USD ${r.quoteUsd.toLocaleString("vi-VN")}/khách` : ""}${r.quoteState === "VIEWED" ? ` · đã mở ${r.quoteViews} lần` : r.quoteState === "SENT" && r.quoteShared ? " · khách chưa mở" : ""}`
    : "";
  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={r.href} className="block truncate font-medium hover:underline">{r.customerName}</Link>
          {r.code && <div className="truncate font-mono text-xs text-muted-foreground">{r.code}</div>}
        </div>
        <span className="flex shrink-0 items-center gap-1">
          {r.canFollowUp && <PriorityStar requestId={r.id} name={r.customerName} on={r.priority} />}
          <RequestStatusBadge s={r.status} hold={!!r.holdUntil} />
        </span>
      </div>
      {r.status !== "WON" && (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <NextCell r={r} today={today} canMessage={canMessage} />
          {canMessage && OPEN(r) && <ContactButtons compact phone={r.phone} email={r.email} name={r.customerName} />}
        </div>
      )}
      <div className="text-muted-foreground">{[travel || "Chưa rõ ngày đến", r.pax ? `${paxText(r)} khách` : "", r.days ? `${r.days} ngày` : ""].filter(Boolean).join(" · ")}</div>
      {(r.tour || r.refPackage) && <div className="truncate text-xs text-muted-foreground">Ref package: {[r.tour, r.refPackage !== r.tour && r.refPackage].filter(Boolean).join(" · ")}</div>}
      {r.route.trim() && <div className="line-clamp-2 text-xs break-words text-muted-foreground">{r.route}</div>}
      {quote && <Link href={`/quotes/${r.quoteId}`} className="block truncate text-primary hover:underline">{quote}</Link>}
      <div className="flex min-h-7 items-center justify-between gap-3 border-t pt-2 text-xs text-muted-foreground">
        {showSales ? <SalesCell r={r} options={salesOptions} /> : <span>{r.source}</span>}
        <ChannelTag channel={r.channel} partner={r.partner} />
        <span className="shrink-0">nhận {dm(r.receivedAt)}</span>
      </div>
    </div>
  );
}

export function RequestsTable({
  packed,
  today,
  meId,
  salesOptions,
  sources,
  partners,
  showSales,
  showQuotes = true,
  canMessage,
  assignSales,
  showAds = false,
  viewSwitch,
  linkTours,
}: {
  /** Mở được trang tour mẫu */
  linkTours: boolean;
  viewSwitch: React.ReactNode;
  /** Mã quảng cáo: Marketing cần, người khác mở ở nút Cột */
  showAds?: boolean;
  /** Chia sales hàng loạt (người có quyền chia) — danh sách team Sales */
  assignSales?: { value: string; label: string }[];
  /** Dòng gửi dạng cột (`packRows`) — vài nghìn request */
  packed: PackedRows<Omit<RequestRow, "href">>;
  today: string;
  meId: string;
  salesOptions: { value: string; label: string }[];
  sources: string[];
  partners: Partner[];
  showSales: boolean;
  showQuotes?: boolean;
  /** Được nhắn khách → có nút WhatsApp / gọi / email */
  canMessage: boolean;
}) {
  const rows = useMemo<RequestRow[]>(() => unpackRows(packed).map((r) => ({ ...r, href: leadUrl(r) })), [packed]);
  const [tab, pickTab] = useListTab<TabKey>("requests:seg", TABS.map((t) => t.id), "open");
  const data = useMemo(() => rows.filter((r) => inTab(r, tab, today)).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)), [rows, tab, today]);
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.id, rows.filter((r) => inTab(r, t.id, today)).length])) as Record<TabKey, number>, [rows, today]);

  const groupBy = useCallback(
    (r: RequestRow): RowGroup | null => {
      const g = dueGroup(r, today);
      if (!g) return null;
      return { key: g, label: DUE_GROUP_LABEL[g], rank: DUE_GROUPS.indexOf(g), tone: g === "OVERDUE" ? "red" : g === "TODAY" ? "amber" : undefined, order: dueOrder(r) };
    },
    [today],
  );

  const columns: ColumnDef<RequestRow, unknown>[] = [
    {
      accessorKey: "customerName",
      header: "Khách hàng",
      meta: { label: "Khách" },
      enableHiding: false,
      cell: ({ row }) => {
        const r = row.original;
        return (
          <div className="flex w-44 items-start gap-1 sm:w-60">
            {r.canFollowUp && <PriorityStar requestId={r.id} name={r.customerName} on={r.priority} className="-ml-1.5" />}
            <div className="min-w-0 flex-1">
              {r.code && <div className="truncate font-mono text-[11px] text-muted-foreground">{r.code}</div>}
              <Link href={r.href} className="block truncate font-medium hover:underline">{r.customerName}</Link>
              <ChannelTag channel={r.channel} partner={r.partner} />
            </div>
          </div>
        );
      },
    },
    {
      accessorKey: "receivedAt",
      header: "Ngày nhận",
      sortDescFirst: true,
      meta: { label: "Ngày nhận" },
      cell: ({ getValue }) => {
        const d = getValue() as string;
        const n = diffDays(d, today);
        return (
          <div className="whitespace-nowrap">
            {dm(d)}
            <div className="text-xs text-muted-foreground">{n <= 0 ? "hôm nay" : `${n} ngày trước`}</div>
          </div>
        );
      },
    },
    { accessorKey: "salesId", header: "Sales", meta: { label: "Sales" }, filterFn: orNone((r) => r.salesId), sortingFn: (a, b) => a.original.salesName.localeCompare(b.original.salesName, "vi"), cell: ({ row }) => <SalesCell r={row.original} options={salesOptions} /> },
    {
      accessorKey: "travel",
      header: "Ngày đến",
      meta: { label: "Ngày đến" },
      cell: ({ row }) => (
        <div className="whitespace-nowrap">
          {row.original.travelIsDate ? fmtDate(row.original.travel) : <span className="text-muted-foreground">{row.original.travel || "chưa rõ"}</span>}
          {row.original.days ? <div className="text-xs text-muted-foreground">{row.original.days} ngày</div> : null}
        </div>
      ),
    },
    { accessorKey: "pax", header: "Pax", meta: { label: "Pax", align: "right" }, cell: ({ row }) => paxText(row.original) },
    {
      accessorKey: "followUps",
      header: "Follow-up",
      meta: { label: "Follow-up" },
      cell: ({ row }) => <FollowUpCell r={row.original} />,
    },
    { accessorKey: "status", header: "Trạng thái", meta: { label: "Trạng thái" }, cell: ({ row }) => <RequestStatusBadge s={row.original.status} hold={!!row.original.holdUntil} /> },
    {
      accessorKey: "nextFollowUpAt",
      header: "Việc tiếp",
      meta: { label: "Việc tiếp", headerClassName: "border-l border-dashed", className: "border-l border-dashed" },
      // Bộ lọc theo tình trạng lịch (Quá hạn / Hôm nay / Đã hẹn / Chưa hẹn), cột vẫn sắp theo ngày hẹn
      filterFn: (row, _id, v) => !v || v === "__all" || followUpState(row.original, today) === v,
      cell: ({ row }) => <NextCell r={row.original} today={today} canMessage={canMessage} />,
    },
    {
      accessorKey: "lostCode",
      header: "Lý do",
      meta: { label: "Lý do không chốt", headerClassName: "border-l border-dashed", className: "border-l border-dashed" },
      cell: ({ row }) => <LostCell r={row.original} />,
    },
    {
      accessorKey: "quoteState",
      header: "Báo giá",
      meta: { label: "Báo giá" },
      cell: ({ row }) => {
        const r = row.original;
        if (!r.quoteId) return <span className="text-muted-foreground">—</span>;
        const main =
          r.quoteState === "DRAFT" ? `RV${r.quoteRev} nháp`
          : `RV${r.quoteRev}${r.quoteUsd ? ` · USD ${r.quoteUsd.toLocaleString("vi-VN")}/khách` : ""}`;
        const sentDays = r.quoteSentAt ? diffDays(r.quoteSentAt, today) : 0;
        const sub =
          r.quoteState === "ACCEPTED" ? <span className="text-emerald-700">khách xác nhận</span>
          : r.quoteState === "VIEWED" ? <span className="text-emerald-700">đã mở {r.quoteViews} lần</span>
          : r.quoteState === "SENT" && r.quoteShared ? <span className={cn(sentDays >= 3 && OPEN(r) && "text-rose-700")}>khách chưa mở{sentDays > 0 ? ` · gửi ${sentDays} ngày` : ""}</span>
          : r.quoteState === "SENT" ? <>gửi {r.quoteSentAt ? dm(r.quoteSentAt) : ""}</>
          : null;
        return (
          <Link href={`/quotes/${r.quoteId}`} title="Mở báo giá" className="block text-[13px] whitespace-nowrap hover:underline">
            {main}
            {(sub || r.quoteDraftRev > 0) && (
              <div className="text-xs text-muted-foreground">
                {sub}{sub && r.quoteDraftRev > 0 && " · "}{r.quoteDraftRev > 0 && `đang soạn RV${r.quoteDraftRev}`}
              </div>
            )}
          </Link>
        );
      },
    },
    {
      id: "package",
      accessorFn: (r) => r.tour || r.refPackage,
      header: "Ref package",
      meta: { label: "Ref package · tour mẫu" },
      cell: ({ row }) => <PackageCell r={row.original} link={linkTours} />,
    },
    {
      accessorKey: "route",
      header: "Notes",
      meta: { label: "Notes của khách" },
      enableSorting: false,
      cell: ({ row }) => <NotesCell text={row.original.route.trim()} />,
    },
    {
      accessorKey: "source",
      header: "Nguồn",
      meta: { label: "Nguồn" },
      filterFn: orNone((r) => r.source),
      cell: ({ getValue }) => (getValue() ? <span className="rounded bg-muted px-1.5 text-[11px] leading-[18px] whitespace-nowrap text-muted-foreground">{getValue() as string}</span> : null),
    },
    {
      accessorKey: "channel",
      header: "Kênh bán",
      meta: { label: "Kênh bán" },
      filterFn: (row, _id, v) => channelFilterValues(row.original.channel, row.original.partnerId).includes(v as string),
      cell: ({ row }) => channelTag(row.original.channel, row.original.partner) || "B2C",
    },
    {
      accessorKey: "adId",
      header: "Ads ID",
      meta: { label: "Ads ID" },
      cell: ({ getValue }) => (getValue() ? <span className="font-mono text-xs text-sky-700">{getValue() as string}</span> : <span className="text-muted-foreground">—</span>),
    },
    {
      accessorKey: "bookingNo",
      header: "Booking",
      meta: { label: "Booking" },
      cell: ({ row }) =>
        row.original.bookingId ? (
          <Link href={row.original.href} className={`font-mono text-xs whitespace-nowrap hover:underline ${row.original.bookingCancelled ? "text-muted-foreground line-through" : ""}`}>
            {row.original.bookingNo}
          </Link>
        ) : <span className="text-muted-foreground">—</span>,
    },
    {
      id: "contact",
      header: "Liên hệ",
      meta: { label: "Liên hệ" },
      enableSorting: false,
      cell: ({ row }) => <ContactButtons compact phone={row.original.phone} email={row.original.email} name={row.original.customerName} />,
    },
  ];

  // Ô lọc Sales: chính mình đứng đầu
  const mineFirst = [...salesOptions.filter((o) => o.value === meId).map((o) => ({ ...o, label: `${o.label} (tôi)` })), ...salesOptions.filter((o) => o.value !== meId)];
  // Mỗi tab chỉ có cột mang thông tin: Đã chốt / Không chốt → bỏ Trạng thái (trùng tên tab); Không chốt → Lý do thay Việc tiếp; đang mở → chưa có Booking. Không xem được báo giá / không nhắn khách → bỏ cột tương ứng
  const hide = new Set([
    ...(showQuotes ? [] : ["quoteState"]), ...(canMessage ? [] : ["contact"]),
    ...(tab === "lost" ? ["status", "nextFollowUpAt", "bookingNo"] : tab === "won" ? ["status", "nextFollowUpAt", "lostCode"] : mixed(tab) ? ["lostCode"] : ["lostCode", "bookingNo"]),
  ]);
  // Người dùng chốt 12/2026: Ngày nhận, Ref package ngay sau sales; Việc tiếp, Báo giá đứng trước Nguồn
  const ORDER = ["customerName", "salesId", "receivedAt", "package", "lostCode", "travel", "pax", "status", "followUps", "route", "nextFollowUpAt", "quoteState", "source", "channel", "bookingNo", "contact", "adId"];
  const colId = (c: ColumnDef<RequestRow, unknown>) => (c as { accessorKey?: string }).accessorKey ?? c.id ?? "";
  const cols = columns.filter((c) => !hide.has(colId(c))).sort((a, b) => ORDER.indexOf(colId(a)) - ORDER.indexOf(colId(b)));
  const has = (id: string) => !hide.has(id);
  return (
    <div className="space-y-3">
      <ListTabs label="Giai đoạn request" tabs={TABS} value={tab} onChange={pickTab} counts={counts} />
      <DataTable
        storageKey="requests:v4"
        columns={cols}
        data={data}
        rowHref={(r) => r.href}
        mobileCard={(r) => <RequestCard r={r} today={today} showSales={showSales} showQuotes={showQuotes} salesOptions={salesOptions} canMessage={canMessage} />}
        bulk={{
          rowId: (r) => r.id,
          canSelect: (r) => r.canFollowUp,
          bar: (ids, clear) => (
            <RequestBulkBar ids={ids} today={today} clear={clear}>
              {assignSales && <BulkAssign ids={ids} label="Chia sales" options={assignSales} run={(id, who) => assignRequestSales(id, who)} consequence="Code tour chưa sửa tay sẽ đổi theo sales mới." onDone={clear} />}
            </RequestBulkBar>
          ),
        }}
        summaryTop
        stickyScrollbar
        pagerTop
        viewSwitch={viewSwitch}
        groupBy={groupBy}
        autoGroup
        todo={tab === "won" || tab === "lost" ? undefined : (r) => todoItems({ rows: r, today, showSales, showQuotes })}
        period={tab === "today" ? undefined : { today, fields: [{ key: "receivedAt", label: "Ngày nhận", date: (r) => r.receivedAt }] }}
        quickFilters={quickFilters(today)}
        searchText={searchText}
        searchNote={(q) => <OtherTabHits query={q} tabs={TABS.filter((t) => t.id !== tab && t.id !== "star" && !mixed(t.id) && tab !== "all")} onPick={pickTab} rows={rows} inTab={(r, t) => inTab(r, t, today)} text={searchText} />}
        searchPlaceholder="Tìm tên, phone, email, code…"
        initialHidden={{ salesId: showSales, adId: showAds }}
        facets={[
          ...(showSales ? [{ columnId: "salesId", label: "Sales", options: [...mineFirst, { value: "none", label: "Chưa chia sales" }] }] : []),
          ...(tab === "lost" ? [{ columnId: "lostCode", label: "Lý do", options: LOST_CODES.map((c) => ({ value: c, label: LOST_LABEL[c] })) }] : []),
          { columnId: "source", label: "Nguồn", options: [...sources.map((s) => ({ value: s, label: s })), { value: "none", label: "Không rõ" }] },
          { columnId: "channel", label: "Kênh bán", options: channelFilterOptions(partners) },
          ...(tab === "won" || tab === "lost" ? [] : [{ columnId: "status", label: "Trạng thái", options: REQUEST_STATUSES.filter((s) => mixed(tab) || OPEN({ status: s })).map((s) => ({ value: s, label: REQUEST_STATUS_LABEL[s] })) }]),
          ...(showQuotes ? [{ columnId: "quoteState", label: "Báo giá", options: (Object.keys(QUOTE_STATE_LABEL) as QuoteState[]).map((s) => ({ value: s, label: QUOTE_STATE_LABEL[s] })) }] : []),
          ...(has("nextFollowUpAt") ? [{ columnId: "nextFollowUpAt", label: "Follow-up", options: Object.entries(FOLLOW_UP_STATE_LABEL).map(([value, label]) => ({ value, label })) }] : []),
        ]}
      />
    </div>
  );
}
