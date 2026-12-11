"use client";

import { FollowUpDialog } from "@/components/follow-up-form";

import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable, type QuickFilter, type SummaryCtl } from "@/components/data-table";
import { PeriodCountsBar, SumCard, SumGrid } from "@/components/summary-cards";
import { periodCounts } from "@/lib/domain/period";
import { cn } from "@/lib/utils";
import { FollowUpAlert, RequestStatusBadge, ToneBadge } from "@/components/status-badge";
import { fmtDate } from "@/lib/domain/dates";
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
  noReplyStreak: number;
}

const OPEN = (r: RequestRow) => r.status !== "WON" && r.status !== "LOST";
const pct = (a: number, b: number) => `${(b ? (a / b) * 100 : 0).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;

function quickFilters(today: string): QuickFilter<RequestRow>[] {
  return [
    { key: "unassigned", label: "Chưa chia sales", test: (r) => !r.salesId && OPEN(r) },
    { key: "new", label: "Mới, chưa liên hệ", test: (r) => r.status === "NEW" },
    { key: "fu_due", label: "Follow-up đến hạn", test: (r) => ["OVERDUE", "TODAY"].includes(followUpState(r, today)) },
    { key: "quote_wait", label: "Báo giá chờ khách", test: (r) => OPEN(r) && (r.quoteState === "SENT" || r.quoteState === "VIEWED") },
    { key: "won", label: "Đã ra booking", test: (r) => r.converted === "YES" },
  ];
}

function ConvertSummary({ rows, all, today, ctl, showSales }: { rows: RequestRow[]; all: RequestRow[]; today: string; ctl: SummaryCtl; showSales: boolean }) {
  const won = rows.filter((r) => r.converted === "YES");
  const revenue = won.reduce((t, r) => t + (r.bookingPrice ?? 0), 0);
  const hasRevenue = won.some((r) => r.bookingPrice !== null);
  const q = Object.fromEntries(quickFilters(today).map((f) => [f.key, rows.filter(f.test).length]));
  const overdue = rows.filter((r) => followUpState(r, today) === "OVERDUE").length;
  return (
    <div className="space-y-2">
      <PeriodCountsBar label="Request mới" counts={periodCounts(all, (r) => r.receivedAt, today)} ctl={ctl} />
      <SumGrid className="lg:grid-cols-4">
        {showSales && <SumCard label="Chưa chia sales" value={q.unassigned} tone={q.unassigned ? "warn" : undefined} quick="unassigned" ctl={ctl} />}
        <SumCard label="Mới, chưa liên hệ" value={q.new} tone={q.new ? "warn" : undefined} quick="new" ctl={ctl} />
        <SumCard label="Follow-up đến hạn" value={q.fu_due} hint={`${overdue} quá hạn · ${q.fu_due - overdue} hôm nay`} tone={overdue ? "bad" : undefined} quick="fu_due" ctl={ctl} />
        <SumCard label="Báo giá chờ khách" value={q.quote_wait} info="Đã gửi báo giá (khách đã mở hoặc chưa), request chưa chốt / chưa mất" quick="quote_wait" ctl={ctl} />
        <SumCard label="Request" value={rows.length.toLocaleString("vi-VN")} />
        <SumCard label="Đã ra booking" value={won.length.toLocaleString("vi-VN")} quick="won" ctl={ctl} />
        <SumCard label="Tỷ lệ convert" value={pct(won.length, rows.length)} />
        {hasRevenue && <SumCard label="Doanh thu từ booking" value={revenue.toLocaleString("vi-VN")} />}
      </SumGrid>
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
  const columns: ColumnDef<RequestRow, unknown>[] = [
    {
      accessorKey: "customerName",
      header: "Khách",
      meta: { label: "Khách" },
      enableHiding: false,
      cell: ({ row }) => (
        <div className="min-w-48">
          <Link href={row.original.href} className="font-medium hover:underline">
            {row.original.customerName}
          </Link>
          <div className="font-mono text-xs text-muted-foreground">{row.original.code || "—"}</div>
        </div>
      ),
    },
    { accessorKey: "salesId", header: "Sales", meta: { label: "Sales" }, cell: ({ row }) => <span className={cn(!row.original.salesId && "text-amber-600")}>{row.original.salesName}</span> },
    { accessorKey: "receivedAt", header: "Ngày nhận", meta: { label: "Ngày nhận" }, cell: ({ getValue }) => fmtDate(getValue() as string) },
    {
      accessorKey: "travel",
      header: "Ngày đi",
      meta: { label: "Ngày đi" },
      cell: ({ row }) => (row.original.travelIsDate ? fmtDate(row.original.travel) : <span className="text-muted-foreground">{row.original.travel}</span>),
    },
    { accessorKey: "pax", header: "Khách", meta: { label: "Số khách", align: "right" } },
    { accessorKey: "days", header: "Ngày", meta: { label: "Số ngày", align: "right" } },
    { accessorKey: "route", header: "Hành trình / notes", meta: { label: "Hành trình", className: "max-w-56 truncate" } },
    { accessorKey: "source", header: "Nguồn", meta: { label: "Nguồn" } },
    { accessorKey: "status", header: "Trạng thái", meta: { label: "Trạng thái" }, cell: ({ row }) => <RequestStatusBadge s={row.original.status} /> },
    {
      accessorKey: "quoteState",
      header: "Báo giá",
      meta: { label: "Báo giá" },
      cell: ({ row }) =>
        row.original.quoteId ? (
          <Link href={`/quotes/${row.original.quoteId}`} title="Mở báo giá" className="whitespace-nowrap">
            <ToneBadge t={row.original.quoteTone} className="hover:underline">{row.original.quoteLabel}</ToneBadge>
          </Link>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      accessorKey: "nextFollowUpAt",
      header: "Follow-up",
      meta: { label: "Follow-up" },
      // Bộ lọc theo tình trạng lịch (Quá hạn / Hôm nay / Đã hẹn / Chưa đặt lịch), cột vẫn sắp theo ngày hẹn
      filterFn: (row, _id, v) => !v || v === "__all" || followUpState(row.original, today) === v,
      cell: ({ row }) =>
        ["WON", "LOST"].includes(row.original.status) ? null : (
          <div className="flex items-center gap-2 whitespace-nowrap">
            <FollowUpAlert date={row.original.nextFollowUpAt || undefined} today={today} />
            {row.original.nextFollowUpAt && <span className="text-xs text-muted-foreground">{fmtDate(row.original.nextFollowUpAt)}</span>}
            {row.original.canFollowUp && (
              <FollowUpDialog
                requestId={row.original.id}
                title={row.original.code ? `${row.original.customerName} · ${row.original.code}` : row.original.customerName}
                today={today}
                streak={row.original.noReplyStreak}
                leadHref={`/requests/${row.original.id}`}
              />
            )}
          </div>
        ),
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
  ];

  // Báo giá trong app tắt (feature flag) → bỏ cột + bộ lọc báo giá
  const cols = showQuotes ? columns : columns.filter((c) => (c as { accessorKey?: string }).accessorKey !== "quoteState");
  return (
    <DataTable
      storageKey="requests"
      columns={cols}
      data={rows}
      rowHref={(r) => r.href}
      summary={(r, ctl) => <ConvertSummary rows={r} all={rows} today={today} ctl={ctl} showSales={showSales} />}
      period={{ today, fields: [{ key: "receivedAt", label: "Ngày nhận", date: (r) => r.receivedAt }] }}
      quickFilters={quickFilters(today)}
      searchText={(r) => `${r.customerName} ${r.code} ${r.phone} ${r.email} ${r.route} ${r.bookingNo} ${r.bookingCode}`}
      searchPlaceholder="Tìm tên, code, phone, email…"
      initialSorting={[{ id: "receivedAt", desc: true }]}
      initialHidden={{ salesId: showSales, days: false, followUps: showSales }}
      facets={[
        { columnId: "status", label: "Trạng thái", options: REQUEST_STATUSES.map((s) => ({ value: s, label: REQUEST_STATUS_LABEL[s] })) },
        ...(showQuotes ? [{ columnId: "quoteState", label: "Báo giá", options: (Object.keys(QUOTE_STATE_LABEL) as QuoteState[]).map((s) => ({ value: s, label: QUOTE_STATE_LABEL[s] })) }] : []),
        ...(showSales ? [{ columnId: "salesId", label: "Sales", options: salesOptions }] : []),
        { columnId: "nextFollowUpAt", label: "Follow-up", options: Object.entries(FOLLOW_UP_STATE_LABEL).map(([value, label]) => ({ value, label })) },
        { columnId: "followUps", label: "Số lần FL", options: (Object.keys(FOLLOW_UP_COUNT_LABEL) as FollowUpCountBucket[]).map((value) => ({ value, label: FOLLOW_UP_COUNT_LABEL[value] })) },
        { columnId: "source", label: "Nguồn", options: sources.map((s) => ({ value: s, label: s })) },
        { columnId: "converted", label: "Convert", options: [{ value: "YES", label: "Đã ra booking" }, { value: "NO", label: "Chưa ra booking" }] },
      ]}
    />
  );
}
