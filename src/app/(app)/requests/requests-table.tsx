"use client";

import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/data-table";
import { FollowUpAlert, RequestStatusBadge, ToneBadge } from "@/components/status-badge";
import { fmtDate } from "@/lib/domain/dates";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { QUOTE_STATE_LABEL, type QuoteState } from "@/lib/domain/quote";
import { REQUEST_STATUSES, type RequestStatus } from "@/lib/domain/types";

export interface RequestRow {
  id: string;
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
  phone: string;
  email: string;
  quoteState: QuoteState;
  quoteLabel: string;
  quoteTone: "green" | "blue" | "amber" | "gray";
  quoteId: string;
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
          <Link href={`/trips/${row.original.id}`} className="font-medium hover:underline">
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
      cell: ({ row }) =>
        ["WON", "LOST"].includes(row.original.status) ? null : (
          <div className="flex items-center gap-2 whitespace-nowrap">
            <FollowUpAlert date={row.original.nextFollowUpAt || undefined} today={today} />
            {row.original.nextFollowUpAt && <span className="text-xs text-muted-foreground">{fmtDate(row.original.nextFollowUpAt)}</span>}
          </div>
        ),
    },
    { accessorKey: "followUps", header: "FL", meta: { label: "Số lần FL", align: "right" } },
  ];

  // Báo giá trong app tắt (feature flag) → bỏ cột + bộ lọc báo giá
  const cols = showQuotes ? columns : columns.filter((c) => (c as { accessorKey?: string }).accessorKey !== "quoteState");
  return (
    <DataTable
      storageKey="requests"
      columns={cols}
      data={rows}
      rowHref={(r) => `/trips/${r.id}`}
      searchText={(r) => `${r.customerName} ${r.code} ${r.phone} ${r.email} ${r.route}`}
      searchPlaceholder="Tìm tên, code, phone, email…"
      initialSorting={[{ id: "receivedAt", desc: true }]}
      initialHidden={{ salesId: showSales, days: false, followUps: false }}
      facets={[
        { columnId: "status", label: "Trạng thái", options: REQUEST_STATUSES.map((s) => ({ value: s, label: REQUEST_STATUS_LABEL[s] })) },
        ...(showQuotes ? [{ columnId: "quoteState", label: "Báo giá", options: (Object.keys(QUOTE_STATE_LABEL) as QuoteState[]).map((s) => ({ value: s, label: QUOTE_STATE_LABEL[s] })) }] : []),
        ...(showSales ? [{ columnId: "salesId", label: "Sales", options: salesOptions }] : []),
        { columnId: "source", label: "Nguồn", options: sources.map((s) => ({ value: s, label: s })) },
      ]}
    />
  );
}
