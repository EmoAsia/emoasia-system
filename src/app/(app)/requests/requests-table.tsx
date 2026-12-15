"use client";

import { FollowUpDialog } from "@/components/follow-up-form";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import type { ColumnDef } from "@tanstack/react-table";
import { assignRequestSales } from "@/app/actions/requests";
import { DataTable, type QuickFilter, type SummaryCtl } from "@/components/data-table";
import { Metric, MetricRow, Seg } from "@/components/lean";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { inPeriod, periodOptions, periodRange } from "@/lib/domain/period";
import { moneyShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { RequestStatusBadge } from "@/components/status-badge";
import { diffDays, fmtDate } from "@/lib/domain/dates";
import { FOLLOW_UP_COUNT_LABEL, FOLLOW_UP_STATE_LABEL, followUpCountBucket, followUpState, type FollowUpCountBucket } from "@/lib/domain/follow-up";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { QUOTE_STATE_LABEL, type QuoteState } from "@/lib/domain/quote";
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

const OPEN = (r: RequestRow) => r.status !== "WON" && r.status !== "LOST";
const pct = (a: number, b: number) => `${(b ? (a / b) * 100 : 0).toLocaleString("vi-VN", { maximumFractionDigits: 0 })}%`;
const dm = (d: string) => fmtDate(d).slice(0, 5);

type SegKey = "open" | "won" | "lost" | "all";
const SEG_TEST: Record<SegKey, (r: RequestRow) => boolean> = {
  open: OPEN,
  won: (r) => r.status === "WON",
  lost: (r) => r.status === "LOST",
  all: () => true,
};

function quickFilters(today: string): QuickFilter<RequestRow>[] {
  return [
    { key: "unassigned", label: "Chưa chia sales", test: (r) => !r.salesId && OPEN(r) },
    { key: "new", label: "Mới, chưa liên hệ", test: (r) => r.status === "NEW" },
    { key: "fu_due", label: "Follow-up đến hạn", test: (r) => ["OVERDUE", "TODAY"].includes(followUpState(r, today)) },
    { key: "quote_wait", label: "Báo giá chờ khách", test: (r) => OPEN(r) && (r.quoteState === "SENT" || r.quoteState === "VIEWED") },
    { key: "won", label: "Đã ra booking", test: (r) => r.converted === "YES" },
  ];
}

/** Việc tiếp của request còn mở: việc gì + hạn (đỏ quá hạn, vàng hôm nay) */
function nextAction(r: RequestRow, today: string): { label: string; due: string; tone?: "red" | "amber" } | null {
  if (!OPEN(r)) return null;
  const label =
    r.status === "NEW" ? "Liên hệ"
    : r.status === "CONTACTED" ? (r.quoteState === "NONE" ? "Soạn báo giá" : r.quoteState === "DRAFT" ? "Gửi báo giá" : "Follow-up")
    : `Follow-up lần ${r.followUps + 1}`;
  if (r.nextFollowUpAt) {
    const n = diffDays(r.nextFollowUpAt, today);
    if (n > 0) return { label, due: `quá ${n} ngày`, tone: "red" };
    if (n === 0) return { label, due: "hôm nay", tone: "amber" };
    return { label, due: dm(r.nextFollowUpAt) };
  }
  if (r.status === "NEW") {
    const n = diffDays(r.receivedAt, today);
    return n > 0 ? { label, due: `nhận ${n} ngày trước`, tone: "red" } : { label, due: "nhận hôm nay", tone: "amber" };
  }
  return { label, due: "chưa hẹn", tone: "amber" };
}

const initials = (name: string) => {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
};

/** Ô Sales trên dòng: avatar; người có quyền chia bấm để chia / đổi sales */
function SalesCell({ r, options }: { r: RequestRow; options: { value: string; label: string }[] }) {
  const [pending, start] = useTransition();
  const avatar = r.salesId ? (
    <span title={r.salesName} className="inline-flex size-7 items-center justify-center rounded-full bg-sky-100 text-[11px] font-semibold text-sky-800">{initials(r.salesName)}</span>
  ) : null;
  if (!r.canAssign) return avatar ?? <span className="text-xs text-amber-700">Chưa chia</span>;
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
          <button type="button" disabled={pending} aria-label={`Đổi sales: ${r.salesName}`} className="rounded-full disabled:opacity-50">{avatar}</button>
        ) : (
          <button type="button" disabled={pending} aria-label={`Chia sales: ${r.customerName}`} className="inline-flex h-7 items-center gap-1 rounded-md border border-dashed border-amber-400 bg-amber-50 px-2 text-xs font-medium text-amber-700 hover:bg-amber-100 disabled:opacity-50">
            Chia <ChevronDown className="size-3" />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-52 overflow-y-auto">
        {options.map((o) => (
          <DropdownMenuItem key={o.value} onSelect={() => pick(o.value)} className={cn(o.value === r.salesId && "font-semibold")}>{o.label}</DropdownMenuItem>
        ))}
        {r.salesId && <DropdownMenuItem onSelect={() => pick(null)} className="text-muted-foreground">— Bỏ chia —</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ConvertSummary({ rows, all, today, ctl, showSales }: { rows: RequestRow[]; all: RequestRow[]; today: string; ctl: SummaryCtl; showSales: boolean }) {
  // Dòng tổng: mọi request trong khoảng thời gian đang lọc (không theo ô Đang mở / Đã chốt / Mất)
  const range = periodRange(ctl.period, today);
  const inPer = range ? all.filter((r) => inPeriod(r.receivedAt, range)) : all;
  const won = inPer.filter((r) => r.converted === "YES");
  const revenue = won.reduce((t, r) => t + (r.bookingPrice ?? 0), 0);
  const hasRevenue = won.some((r) => r.bookingPrice !== null);
  const perLabel = ctl.period ? periodOptions("past").find((o) => o.value === ctl.period)?.label ?? "Khoảng đã chọn" : undefined;
  const q = Object.fromEntries(quickFilters(today).map((f) => [f.key, rows.filter(f.test)]));
  const overdue = rows.filter((r) => followUpState(r, today) === "OVERDUE").length;
  const oldestUnassigned = q.unassigned.reduce((m, r) => (r.receivedAt < m ? r.receivedAt : m), today);
  const ageU = diffDays(oldestUnassigned, today);
  const newOld = q.new.filter((r) => r.receivedAt < today).length;
  const unopened = q.quote_wait.filter((r) => r.quoteShared && r.quoteViews === 0).length;
  const m = (key: string) => ({ active: ctl.quick === key, onClick: () => ctl.toggleQuick(key) });
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground tabular-nums">
        {[perLabel, `${inPer.length.toLocaleString("vi-VN")} request`, `${won.length.toLocaleString("vi-VN")} ra booking (${pct(won.length, inPer.length)})`, hasRevenue ? `doanh thu ${moneyShort(revenue)}` : undefined].filter(Boolean).join(" · ")}
      </p>
      <MetricRow>
        {showSales && (
          <Metric label="Chưa chia sales" value={q.unassigned.length} tone={q.unassigned.length ? "warn" : undefined}
            hint={q.unassigned.length ? (ageU > 0 ? `cũ nhất ${ageU} ngày` : "nhận hôm nay") : undefined} {...m("unassigned")} />
        )}
        <Metric label="Mới, chưa liên hệ" value={q.new.length} tone={q.new.length ? "warn" : undefined} hint={newOld ? `nhận từ hôm qua: ${newOld}` : undefined} {...m("new")} />
        <Metric label="Follow-up đến hạn" value={q.fu_due.length} tone={overdue ? "bad" : undefined} hint={`${overdue} quá hạn · ${q.fu_due.length - overdue} hôm nay`} {...m("fu_due")} />
        <Metric label="Báo giá chờ khách" value={q.quote_wait.length} hint={unopened ? `${unopened} khách chưa mở link` : undefined}
          info="Đã gửi báo giá (khách đã mở hoặc chưa), request chưa chốt / chưa mất" {...m("quote_wait")} />
      </MetricRow>
      {showSales && <BySales rows={rows} today={today} />}
    </div>
  );
}

/** Bảng nhỏ theo sales (gập / mở) — theo các dòng đang lọc */
function BySales({ rows, today }: { rows: RequestRow[]; today: string }) {
  const groups = new Map<string, RequestRow[]>();
  for (const r of rows) groups.set(r.salesName, [...(groups.get(r.salesName) ?? []), r]);
  const list = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  if (list.length === 0) return null;
  return (
    <details className="rounded-lg border bg-card text-sm">
      <summary className="cursor-pointer px-3 py-2 font-medium select-none">Theo sales ({list.length})</summary>
      <div className="overflow-x-auto border-t">
        <table className="w-full min-w-[32rem]">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="px-3 py-1.5 text-left font-normal">Sales</th>
              <th className="px-3 text-right font-normal">Request</th>
              <th className="px-3 text-right font-normal">Chưa liên hệ</th>
              <th className="px-3 text-right font-normal">FU quá hạn</th>
              <th className="px-3 text-right font-normal">Ra booking</th>
              <th className="px-3 text-right font-normal">Tỷ lệ</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {list.map(([name, rs]) => {
              const won = rs.filter((r) => r.converted === "YES").length;
              const fresh = rs.filter((r) => r.status === "NEW").length;
              const od = rs.filter((r) => followUpState(r, today) === "OVERDUE").length;
              return (
                <tr key={name} className="border-b last:border-0">
                  <td className={cn("px-3 py-1.5", name === "Chưa chia" && "text-amber-600")}>{name}</td>
                  <td className="px-3 text-right">{rs.length}</td>
                  <td className={cn("px-3 text-right", fresh > 0 && "text-amber-600")}>{fresh}</td>
                  <td className={cn("px-3 text-right", od > 0 && "text-rose-600")}>{od}</td>
                  <td className="px-3 text-right">{won}</td>
                  <td className="px-3 text-right">{pct(won, rs.length)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function RequestsTable({
  rows,
  today,
  salesOptions,
  sources,
  showSales,
  showQuotes = true,
}: {
  rows: RequestRow[];
  today: string;
  salesOptions: { value: string; label: string }[];
  sources: string[];
  showSales: boolean;
  showQuotes?: boolean;
}) {
  const [seg, setSeg] = useState<SegKey>("open");
  useEffect(() => {
    const v = localStorage.getItem("requests:seg") as SegKey | null;
    if (v && v in SEG_TEST) setSeg(v);
  }, []);
  const pickSeg = (v: SegKey) => {
    setSeg(v);
    localStorage.setItem("requests:seg", v);
  };
  const data = useMemo(() => rows.filter(SEG_TEST[seg]), [rows, seg]);
  const openCount = useMemo(() => rows.filter(OPEN).length, [rows]);

  const columns: ColumnDef<RequestRow, unknown>[] = [
    {
      accessorKey: "customerName",
      header: "Khách · nhu cầu",
      meta: { label: "Khách" },
      enableHiding: false,
      cell: ({ row }) => {
        const r = row.original;
        const sub = r.bookingNo ? `→ ${r.bookingNo}${r.bookingCode ? ` · ${r.bookingCode}` : ""}` : r.route || r.code;
        return (
          <div className="max-w-80 min-w-52">
            <div className="flex min-w-0 items-center gap-1.5">
              <Link href={r.href} className="truncate font-medium hover:underline">{r.customerName}</Link>
              {r.source && <span className="shrink-0 rounded bg-muted px-1.5 text-[11px] leading-[18px] text-muted-foreground">{r.source}</span>}
            </div>
            {sub && <div className={cn("truncate text-xs text-muted-foreground", r.bookingCancelled && "line-through")} title={sub}>{sub}</div>}
          </div>
        );
      },
    },
    { accessorKey: "receivedAt", header: "Ngày nhận", meta: { label: "Ngày nhận" }, cell: ({ getValue }) => fmtDate(getValue() as string) },
    {
      accessorKey: "travel",
      header: "Đi",
      meta: { label: "Ngày đi" },
      cell: ({ row }) => (
        <div className="whitespace-nowrap">
          {row.original.travelIsDate ? dm(row.original.travel) : <span className="text-muted-foreground">{row.original.travel || "chưa rõ"}</span>}
          {row.original.days ? <div className="text-xs text-muted-foreground">{row.original.days} ngày</div> : null}
        </div>
      ),
    },
    { accessorKey: "pax", header: "Khách", meta: { label: "Số khách", align: "right" } },
    { accessorKey: "days", header: "Ngày", meta: { label: "Số ngày", align: "right" } },
    { accessorKey: "route", header: "Hành trình / notes", meta: { label: "Hành trình", className: "max-w-56 truncate" } },
    { accessorKey: "source", header: "Nguồn", meta: { label: "Nguồn" } },
    { accessorKey: "status", header: "Giai đoạn", meta: { label: "Giai đoạn" }, cell: ({ row }) => <RequestStatusBadge s={row.original.status} /> },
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
      accessorKey: "nextFollowUpAt",
      header: "Việc tiếp",
      meta: { label: "Việc tiếp" },
      // Bộ lọc theo tình trạng lịch (Quá hạn / Hôm nay / Đã hẹn / Chưa đặt lịch), cột vẫn sắp theo ngày hẹn
      filterFn: (row, _id, v) => !v || v === "__all" || followUpState(row.original, today) === v,
      cell: ({ row }) => {
        const r = row.original;
        const n = nextAction(r, today);
        if (!n) return <span className="text-muted-foreground">—</span>;
        return (
          <div className="flex items-center justify-between gap-2 whitespace-nowrap">
            <span className={cn(n.tone === "red" && "text-rose-600", n.tone === "amber" && "text-amber-700")}>{n.label} · {n.due}</span>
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
      accessorKey: "followUps",
      header: "FL",
      meta: { label: "Số lần FL", align: "right" },
      filterFn: (row, _id, v) => !v || v === "__all" || followUpCountBucket(row.original.followUps) === v,
      cell: ({ row }) => (
        <div className="text-right whitespace-nowrap tabular-nums">
          {row.original.followUps}
          {row.original.lastFollowUpAt && <div className="text-xs text-muted-foreground">gần nhất {fmtDate(row.original.lastFollowUpAt)}</div>}
        </div>
      ),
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
        ) : null,
    },
    { accessorKey: "salesId", header: "Sales", meta: { label: "Sales" }, sortingFn: (a, b) => a.original.salesName.localeCompare(b.original.salesName), cell: ({ row }) => <SalesCell r={row.original} options={salesOptions} /> },
  ];

  // Báo giá trong app tắt (feature flag) → bỏ cột + bộ lọc báo giá
  const cols = showQuotes ? columns : columns.filter((c) => (c as { accessorKey?: string }).accessorKey !== "quoteState");
  return (
    <DataTable
      storageKey="requests"
      columns={cols}
      data={data}
      rowHref={(r) => r.href}
      toolbar={
        <Seg
          label="Lọc theo giai đoạn"
          className="max-w-[calc(100vw-8rem)] overflow-x-auto"
          value={seg}
          onChange={pickSeg}
          options={[
            { id: "open", label: <>Đang mở <span className="font-normal opacity-60 tabular-nums">{openCount}</span></> },
            { id: "won", label: "Đã chốt" },
            { id: "lost", label: "Mất" },
            { id: "all", label: "Tất cả" },
          ]}
        />
      }
      summary={(r, ctl) => <ConvertSummary rows={r} all={rows} today={today} ctl={ctl} showSales={showSales} />}
      period={{ today, fields: [{ key: "receivedAt", label: "Ngày nhận", date: (r) => r.receivedAt }] }}
      quickFilters={quickFilters(today)}
      searchText={(r) => `${r.customerName} ${r.code} ${r.phone} ${r.email} ${r.route} ${r.bookingNo} ${r.bookingCode}`}
      searchPlaceholder="Tìm tên, phone, email, code…"
      initialSorting={[{ id: "receivedAt", desc: true }]}
      initialHidden={{ salesId: showSales, receivedAt: false, days: false, route: false, source: false, followUps: false, converted: false }}
      facets={[
        ...(showSales ? [{ columnId: "salesId", label: "Sales", options: salesOptions }] : []),
        { columnId: "source", label: "Nguồn", options: sources.map((s) => ({ value: s, label: s })) },
        { columnId: "status", label: "Giai đoạn", options: REQUEST_STATUSES.map((s) => ({ value: s, label: REQUEST_STATUS_LABEL[s] })) },
        ...(showQuotes ? [{ columnId: "quoteState", label: "Báo giá", options: (Object.keys(QUOTE_STATE_LABEL) as QuoteState[]).map((s) => ({ value: s, label: QUOTE_STATE_LABEL[s] })) }] : []),
        { columnId: "nextFollowUpAt", label: "Follow-up", options: Object.entries(FOLLOW_UP_STATE_LABEL).map(([value, label]) => ({ value, label })) },
        { columnId: "followUps", label: "Số lần FL", options: (Object.keys(FOLLOW_UP_COUNT_LABEL) as FollowUpCountBucket[]).map((value) => ({ value, label: FOLLOW_UP_COUNT_LABEL[value] })) },
        { columnId: "converted", label: "Convert", options: [{ value: "YES", label: "Đã ra booking" }, { value: "NO", label: "Chưa ra booking" }] },
      ]}
    />
  );
}
