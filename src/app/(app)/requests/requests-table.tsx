"use client";

import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/data-table";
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
  bookingCode: string;
  bookingCancelled: boolean;
  /** Giá bán booking (null nếu không được xem) */
  bookingPrice: number | null;
}

function ConvertSummary({ rows }: { rows: RequestRow[] }) {
  const won = rows.filter((r) => r.converted === "YES");
  const revenue = won.reduce((t, r) => t + (r.bookingPrice ?? 0), 0);
  const hasRevenue = won.some((r) => r.bookingPrice !== null);
  const rate = rows.length ? (won.length / rows.length) * 100 : 0;
  const cards: [string, string][] = [
    ["Request", rows.length.toLocaleString("vi-VN")],
    ["Đã ra booking", won.length.toLocaleString("vi-VN")],
    ["Tỷ lệ convert", `${rate.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`],
    ...(hasRevenue ? ([["Doanh thu từ booking", revenue.toLocaleString("vi-VN")]] as [string, string][]) : []),
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {cards.map(([k, v]) => (
        <div key={k} className="min-w-0 rounded-lg border bg-card px-3 py-2">
          <div className="text-xs text-muted-foreground">{k}</div>
          <div className="truncate text-lg font-semibold tabular-nums">{v}</div>
        </div>
      ))}
    </div>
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
    { accessorKey: "salesId", header: "Sales", meta: { label: "Sales" }, cell: ({ row }) => row.original.salesName },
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
      sortingFn: (a, b) => a.original.bookingCode.localeCompare(b.original.bookingCode),
      cell: ({ row }) =>
        row.original.bookingId ? (
          <Link href={row.original.href} className={`font-mono text-xs whitespace-nowrap hover:underline ${row.original.bookingCancelled ? "text-muted-foreground line-through" : ""}`}>
            {row.original.bookingCode}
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
      summary={(r) => <ConvertSummary rows={r} />}
      searchText={(r) => `${r.customerName} ${r.code} ${r.phone} ${r.email} ${r.route} ${r.bookingCode}`}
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
