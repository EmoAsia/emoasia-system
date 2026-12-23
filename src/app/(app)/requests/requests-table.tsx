"use client";

import { FollowUpDialog } from "@/components/follow-up-form";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import type { ColumnDef } from "@tanstack/react-table";
import { BulkAssign } from "@/components/bulk-assign";
import { assignRequestSales } from "@/app/actions/requests";
import { DataTable, type QuickFilter, type RowGroup, type TodoItem } from "@/components/data-table";
import { Seg } from "@/components/lean";
import { ListTabs, useListTab } from "@/components/list-tabs";
import { InfoTip } from "@/components/info-tip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { RequestStatusBadge } from "@/components/status-badge";
import { diffDays, fmtDate } from "@/lib/domain/dates";
import { FOLLOW_UP_COUNT_LABEL, FOLLOW_UP_STATE_LABEL, followUpCountBucket, followUpState, type FollowUpCountBucket } from "@/lib/domain/follow-up";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { QUOTE_STATE_LABEL, type QuoteState } from "@/lib/domain/quote";
import { DUE_GROUP_LABEL, DUE_GROUPS, dueGroup, isOpenRequest as OPEN, nextAction } from "@/lib/domain/request-list";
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
  pax: number | null;
  days: number | null;
  route: string;
  source: string;
  /** Ads ID quảng cáo Facebook (từ Pancake) */
  adId: string;
  status: RequestStatus;
  nextFollowUpAt: string;
  followUps: number;
  /** Ngày ghi follow-up gần nhất */
  lastFollowUpAt: string;
  phone: string;
  email: string;
  quoteState: QuoteState;
  quoteLabel: string;
  quoteTone: "green" | "blue" | "amber" | "gray";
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
  /** Đã ra booking (không tính booking huỷ) */
  converted: "YES" | "NO";
  bookingId: string;
  bookingNo: string;
  bookingCode: string;
  bookingCancelled: boolean;
  /** Giá bán booking (null nếu không được xem) */
  bookingPrice: number | null;
  /** Ghi follow-up nhanh từ danh sách (request còn mở, người xem sửa được) */
  canFollowUp: boolean;
  /** Chia sales ngay trên dòng (có quyền chia, request chưa chốt) */
  canAssign: boolean;
  noReplyStreak: number;
}

const dm = (d: string) => fmtDate(d).slice(0, 5);

const TABS = [
  { id: "open", label: "Đang mở" },
  { id: "won", label: "Đã chốt" },
  { id: "lost", label: "Mất" },
  { id: "all", label: "Tất cả" },
] as const;
type TabKey = (typeof TABS)[number]["id"];
const TAB_TEST: Record<TabKey, (r: RequestRow) => boolean> = {
  open: OPEN,
  won: (r) => r.status === "WON",
  lost: (r) => r.status === "LOST",
  all: () => true,
};

type GroupKey = "due" | "sales" | "none";
const GROUP_KEYS: GroupKey[] = ["due", "sales", "none"];

function quickFilters(today: string, meId: string): QuickFilter<RequestRow>[] {
  return [
    { key: "unassigned", label: "Chưa chia sales", test: (r) => !r.salesId && OPEN(r) },
    { key: "new", label: "Chưa liên hệ", test: (r) => r.status === "NEW" },
    { key: "fu_overdue", label: "Follow-up quá hạn", test: (r) => followUpState(r, today) === "OVERDUE" },
    { key: "fu_today", label: "Follow-up hôm nay", test: (r) => followUpState(r, today) === "TODAY" },
    // Link cũ từ Dashboard / Tổng quan (?quick=fu_due) — không có chip riêng
    { key: "fu_due", label: "Follow-up đến hạn", test: (r) => ["OVERDUE", "TODAY"].includes(followUpState(r, today)) },
    { key: "quote_wait", label: "Báo giá chờ khách", test: (r) => OPEN(r) && (r.quoteState === "SENT" || r.quoteState === "VIEWED") },
    { key: "mine", label: "Của tôi", test: (r) => r.salesId === meId },
    { key: "won", label: "Đã ra booking", test: (r) => r.converted === "YES" },
  ];
}

const initials = (name: string) => {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
};

/** Ô Sales trên dòng: avatar + tên; người có quyền chia bấm để chia / đổi sales */
function SalesCell({ r, options }: { r: RequestRow; options: { value: string; label: string }[] }) {
  const [pending, start] = useTransition();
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
function todoItems({ rows, today, showSales, meId, closed }: { rows: RequestRow[]; today: string; showSales: boolean; meId: string; closed: boolean }): TodoItem[] {
  const q = Object.fromEntries(quickFilters(today, meId).map((f) => [f.key, rows.filter(f.test)]));
  const ageU = diffDays(q.unassigned.reduce((m, r) => (r.receivedAt < m ? r.receivedAt : m), today), today);
  const unopened = q.quote_wait.filter((r) => r.quoteShared && r.quoteViews === 0).length;
  const out: TodoItem[] = [];
  const chip = (key: string, label: string, tone: "warn" | "bad" | undefined, hint?: string) => {
    out.push({ key, label, count: q[key].length, tone, hint });
  };
  if (!closed) {
    if (showSales) chip("unassigned", "Chưa chia sales", "warn", ageU > 0 ? `cũ nhất ${ageU} ngày` : "nhận hôm nay");
    chip("new", "Chưa liên hệ", "warn");
    chip("fu_overdue", "Follow-up quá hạn", "bad");
    chip("fu_today", "Follow-up hôm nay", undefined);
    chip("quote_wait", "Báo giá chờ khách", undefined, unopened ? `${unopened} chưa mở link` : undefined);
  }
  chip("mine", "Của tôi", undefined);
  return out;
}

/** Số lần follow-up: số + chấm (tối đa 4), ngày gần nhất, cảnh báo khách không trả lời */
function FollowUpCell({ r }: { r: RequestRow }) {
  return (
    <div className="whitespace-nowrap">
      <div className="flex items-center gap-2">
        <b className={cn("tabular-nums", r.noReplyStreak >= 2 && "text-rose-600")}>{r.followUps}</b>
        <span className="flex gap-0.5" aria-hidden>
          {Array.from({ length: 4 }, (_, i) => (
            <i key={i} className={cn("size-2 rounded-full border", i < r.followUps ? "border-primary bg-primary" : "bg-muted")} />
          ))}
        </span>
      </div>
      <div className="text-xs text-muted-foreground">{r.lastFollowUpAt ? `gần nhất ${dm(r.lastFollowUpAt)}` : "chưa follow-up"}</div>
      {r.noReplyStreak >= 2 && <div className="text-xs text-rose-600">{r.noReplyStreak} lần không trả lời</div>}
    </div>
  );
}

/** Thẻ request trên điện thoại: khách · việc tiếp + hạn · nhu cầu · báo giá; ghi follow-up / chia sales ngay trên thẻ */
function RequestCard({ r, today, showSales, showQuotes, salesOptions }: { r: RequestRow; today: string; showSales: boolean; showQuotes: boolean; salesOptions: { value: string; label: string }[] }) {
  const n = nextAction(r, today);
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
        <span className="shrink-0"><RequestStatusBadge s={r.status} /></span>
      </div>
      {n && (
        <div className="flex min-h-7 items-center justify-between gap-2">
          <span className={cn("font-medium", n.tone === "red" && "text-rose-600", n.tone === "amber" && "text-amber-700")}>{n.label} · {n.due}</span>
          {r.canFollowUp && <FollowUpDialog requestId={r.id} title={r.code ? `${r.customerName} · ${r.code}` : r.customerName} today={today} streak={r.noReplyStreak} leadHref={`/requests/${r.id}`} />}
        </div>
      )}
      <div className="text-muted-foreground">{[travel || "Chưa rõ ngày đi", r.pax ? `${r.pax} khách` : "", r.days ? `${r.days} ngày` : ""].filter(Boolean).join(" · ")}</div>
      {quote && <Link href={`/quotes/${r.quoteId}`} className="block truncate text-primary hover:underline">{quote}</Link>}
      <div className="flex min-h-7 items-center justify-between gap-3 border-t pt-2 text-xs text-muted-foreground">
        {showSales ? <SalesCell r={r} options={salesOptions} /> : <span>{r.source}</span>}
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
  showSales,
  showQuotes = true,
  assignSales,
}: {
  /** Chia sales hàng loạt (người có quyền chia) — danh sách team Sales */
  assignSales?: { value: string; label: string }[];
  /** Dòng gửi dạng cột (`packRows`) — vài nghìn request */
  packed: PackedRows<RequestRow>;
  today: string;
  meId: string;
  salesOptions: { value: string; label: string }[];
  sources: string[];
  showSales: boolean;
  showQuotes?: boolean;
}) {
  const rows = useMemo(() => unpackRows(packed), [packed]);
  const [tab, pickTab] = useListTab<TabKey>("requests:seg", TABS.map((t) => t.id), "open");
  const [group, setGroup] = useState<GroupKey>("due");
  useEffect(() => {
    try {
      const v = window.localStorage.getItem("requests:group") as GroupKey | null;
      if (v && GROUP_KEYS.includes(v)) setGroup(v);
    } catch {
      /* bỏ qua */
    }
  }, []);
  const pickGroup = (g: GroupKey) => {
    setGroup(g);
    try {
      window.localStorage.setItem("requests:group", g);
    } catch {
      /* bỏ qua */
    }
  };
  const data = useMemo(() => rows.filter(TAB_TEST[tab]), [rows, tab]);
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.id, rows.filter(TAB_TEST[t.id]).length])) as Record<TabKey, number>, [rows]);

  const groupBy = useCallback(
    (r: RequestRow): RowGroup | null => {
      if (group === "sales") return { key: r.salesId || "~", label: r.salesId ? r.salesName : "Chưa chia sales", rank: r.salesId ? 0 : -1, tone: r.salesId ? undefined : "amber" };
      if (group !== "due") return null;
      const g = dueGroup(r, today);
      if (!g) return null;
      return { key: g, label: DUE_GROUP_LABEL[g], rank: DUE_GROUPS.indexOf(g), tone: g === "OVERDUE" ? "red" : g === "TODAY" ? "amber" : undefined };
    },
    [group, today],
  );

  const columns: ColumnDef<RequestRow, unknown>[] = [
    {
      accessorKey: "customerName",
      header: "Code · Khách · Nhu cầu",
      meta: { label: "Khách" },
      enableHiding: false,
      cell: ({ row }) => {
        const r = row.original;
        return (
          <div className="w-40 sm:w-64">
            {r.code && <div className="truncate font-mono text-[11px] text-muted-foreground">{r.code}</div>}
            <Link href={r.href} className="block truncate font-medium hover:underline">{r.customerName}</Link>
            {r.route && <div className="truncate text-xs text-muted-foreground" title={r.route}>{r.route}</div>}
          </div>
        );
      },
    },
    {
      accessorKey: "receivedAt",
      header: "Ngày nhận",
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
    { accessorKey: "salesId", header: "Sales", meta: { label: "Sales" }, sortingFn: (a, b) => a.original.salesName.localeCompare(b.original.salesName, "vi"), cell: ({ row }) => <SalesCell r={row.original} options={salesOptions} /> },
    {
      accessorKey: "travel",
      header: "Ngày đi",
      meta: { label: "Ngày đi" },
      cell: ({ row }) => (
        <div className="whitespace-nowrap">
          {row.original.travelIsDate ? fmtDate(row.original.travel) : <span className="text-muted-foreground">{row.original.travel || "chưa rõ"}</span>}
          {row.original.days ? <div className="text-xs text-muted-foreground">{row.original.days} ngày</div> : null}
        </div>
      ),
    },
    { accessorKey: "pax", header: "Pax", meta: { label: "Pax", align: "right" } },
    {
      accessorKey: "followUps",
      header: "Follow-up",
      meta: { label: "Follow-up" },
      filterFn: (row, _id, v) => !v || v === "__all" || followUpCountBucket(row.original.followUps) === v,
      cell: ({ row }) => <FollowUpCell r={row.original} />,
    },
    { accessorKey: "status", header: "Trạng thái", meta: { label: "Trạng thái" }, cell: ({ row }) => <RequestStatusBadge s={row.original.status} /> },
    {
      accessorKey: "nextFollowUpAt",
      header: "Việc tiếp",
      meta: { label: "Việc tiếp", headerClassName: "border-l border-dashed", className: "border-l border-dashed" },
      // Bộ lọc theo tình trạng lịch (Quá hạn / Hôm nay / Đã hẹn / Chưa đặt lịch), cột vẫn sắp theo ngày hẹn
      filterFn: (row, _id, v) => !v || v === "__all" || followUpState(row.original, today) === v,
      cell: ({ row }) => {
        const r = row.original;
        const n = nextAction(r, today);
        if (!n) return <span className="text-muted-foreground">—</span>;
        return (
          <div className="flex items-center justify-between gap-2 whitespace-nowrap">
            <span className={cn("font-medium", n.tone === "red" && "text-rose-600", n.tone === "amber" && "text-amber-700")}>{n.label} · {n.due}</span>
            {r.canFollowUp && (
              <span className="opacity-0 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100 max-md:opacity-100">
                <FollowUpDialog
                  requestId={r.id}
                  title={r.code ? `${r.customerName} · ${r.code}` : r.customerName}
                  today={today}
                  streak={r.noReplyStreak}
                  leadHref={`/requests/${r.id}`}
                />
              </span>
            )}
          </div>
        );
      },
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
          : r.quoteState === "SENT" && r.quoteShared ? <span className={cn(sentDays >= 3 && OPEN(r) && "text-rose-600")}>khách chưa mở{sentDays > 0 ? ` · gửi ${sentDays} ngày` : ""}</span>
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
      accessorKey: "source",
      header: "Nguồn",
      meta: { label: "Nguồn" },
      cell: ({ getValue }) => (getValue() ? <span className="rounded bg-muted px-1.5 text-[11px] leading-[18px] whitespace-nowrap text-muted-foreground">{getValue() as string}</span> : null),
    },
    {
      accessorKey: "adId",
      header: "Ads ID",
      meta: { label: "Ads ID" },
      cell: ({ getValue }) => (getValue() ? <span className="font-mono text-xs text-sky-700">{getValue() as string}</span> : <span className="text-muted-foreground">—</span>),
    },
    {
      accessorKey: "converted",
      header: "Booking",
      meta: { label: "Booking (đã convert)" },
      sortingFn: (a, b) => a.original.bookingNo.localeCompare(b.original.bookingNo),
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
      accessorFn: (r) => [r.phone && "SĐT", r.email && "Email"].filter(Boolean).join(" · "),
      cell: ({ getValue }) => <span className="text-xs whitespace-nowrap text-muted-foreground">{(getValue() as string) || "—"}</span>,
    },
  ];

  // Báo giá trong app tắt (feature flag) → bỏ cột + bộ lọc báo giá
  const cols = showQuotes ? columns : columns.filter((c) => (c as { accessorKey?: string }).accessorKey !== "quoteState");
  return (
    <div className="space-y-3">
      <ListTabs label="Giai đoạn request" tabs={TABS} value={tab} onChange={pickTab} counts={counts} />
      <DataTable
        storageKey="requests:v2"
        columns={cols}
        data={data}
        rowHref={(r) => r.href}
        mobileCard={(r) => <RequestCard r={r} today={today} showSales={showSales} showQuotes={showQuotes} salesOptions={salesOptions} />}
        bulk={assignSales ? {
          rowId: (r) => r.id,
          canSelect: (r) => r.status !== "WON" && r.status !== "LOST" && r.href.startsWith("/requests/"),
          bar: (ids, clear) => <BulkAssign ids={ids} label="Chia sales" options={assignSales} run={(id, who) => assignRequestSales(id, who)} consequence="Request chưa có code sẽ được sinh code theo sales mới." onDone={clear} />,
        } : undefined}
        summaryTop
        stickyScrollbar
        pagerTop
        groupBy={group === "none" ? undefined : groupBy}
        pagerStart={
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>Nhóm theo</span>
            <Seg
              label="Nhóm theo"
              value={group}
              onChange={pickGroup}
              options={[
                { id: "due", label: "Việc tiếp" },
                ...(showSales ? [{ id: "sales" as const, label: "Sales" }] : []),
                { id: "none", label: "Không" },
              ]}
            />
            <InfoTip>Việc tiếp: Quá hạn → Hôm nay → Chưa hẹn → Sắp tới (chỉ request đang mở). Trong nhóm vẫn theo cột đang sắp xếp.</InfoTip>
          </span>
        }
        todo={(r) => todoItems({ rows: r, today, showSales, meId, closed: tab === "won" || tab === "lost" })}
        period={{ today, fields: [{ key: "receivedAt", label: "Ngày nhận", date: (r) => r.receivedAt }] }}
        quickFilters={quickFilters(today, meId)}
        searchText={(r) => `${r.customerName} ${r.code} ${r.phone} ${r.email} ${r.route} ${r.bookingNo} ${r.bookingCode} ${r.adId}`}
        searchPlaceholder="Tìm tên, phone, email, code…"
        initialSorting={[{ id: "receivedAt", desc: true }]}
        initialHidden={{ salesId: showSales }}
        facets={[
          ...(showSales ? [{ columnId: "salesId", label: "Sales", options: salesOptions }] : []),
          { columnId: "source", label: "Nguồn", options: sources.map((s) => ({ value: s, label: s })) },
          { columnId: "status", label: "Trạng thái", options: REQUEST_STATUSES.map((s) => ({ value: s, label: REQUEST_STATUS_LABEL[s] })) },
          ...(showQuotes ? [{ columnId: "quoteState", label: "Báo giá", options: (Object.keys(QUOTE_STATE_LABEL) as QuoteState[]).map((s) => ({ value: s, label: QUOTE_STATE_LABEL[s] })) }] : []),
          { columnId: "nextFollowUpAt", label: "Follow-up", options: Object.entries(FOLLOW_UP_STATE_LABEL).map(([value, label]) => ({ value, label })) },
          { columnId: "followUps", label: "Số lần FL", options: (Object.keys(FOLLOW_UP_COUNT_LABEL) as FollowUpCountBucket[]).map((value) => ({ value, label: FOLLOW_UP_COUNT_LABEL[value] })) },
          { columnId: "converted", label: "Convert", options: [{ value: "YES", label: "Đã ra booking" }, { value: "NO", label: "Chưa ra booking" }] },
        ]}
      />
    </div>
  );
}
