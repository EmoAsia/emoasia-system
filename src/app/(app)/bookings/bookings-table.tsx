"use client";

import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/data-table";
import { BookingStatusBadge, OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import type { CommissionState } from "@/lib/domain/commission";
import { fmtDate, fmtMonth } from "@/lib/domain/dates";
import type { MarginFlag } from "@/lib/domain/finance";
import { BOOKING_STATUS_LABEL, OPS_STATUS_LABEL } from "@/lib/domain/labels";
import { BOOKING_STATUSES, OPS_STATUSES, type BookingStatus, type OpsStatus } from "@/lib/domain/types";
import { money, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface BookingRow {
  id: string;
  /** Link trang chuyến đi (request gốc) hoặc trang booking */
  href: string;
  code: string;
  customerName: string;
  salesId: string;
  salesName: string;
  supportName: string;
  closedAt: string;
  startDate: string;
  endDate: string;
  pax: number;
  nationality: string;
  status: BookingStatus;
  opsStatus: OpsStatus;
  price: number;
  airfare: number;
  cost: number;
  profit: number | null;
  margin: number | null;
  marginFlag: MarginFlag;
  paid: number;
  receivable: number;
  commissionMonth: string;
  commissionState: CommissionState;
}

const sum = (k: keyof BookingRow) => (rows: BookingRow[]) => money(rows.reduce((t, r) => t + (Number(r[k]) || 0), 0));

export function BookingsTable({
  rows,
  salesOptions,
  months,
  showSales,
  showFinance,
}: {
  rows: BookingRow[];
  salesOptions: { value: string; label: string }[];
  months: string[];
  showSales: boolean;
  showFinance: boolean;
}) {
  const columns: ColumnDef<BookingRow, unknown>[] = [
    {
      accessorKey: "code",
      header: "Code / khách",
      enableHiding: false,
      meta: { label: "Code" },
      cell: ({ row }) => (
        <div className="min-w-52">
          <Link href={row.original.href} className="font-mono text-[13px] font-medium hover:underline">
            {row.original.code}
          </Link>
          <div className="text-xs text-muted-foreground">{row.original.customerName}</div>
        </div>
      ),
    },
    {
      accessorKey: "salesId",
      header: "Sales",
      meta: { label: "Sales" },
      cell: ({ row }) => (
        <div className="whitespace-nowrap">
          {row.original.salesName}
          {row.original.supportName && <div className="text-xs text-muted-foreground">+ {row.original.supportName}</div>}
        </div>
      ),
    },
    { accessorKey: "closedAt", header: "Ngày chốt", meta: { label: "Ngày chốt" }, cell: ({ getValue }) => fmtDate(getValue() as string) },
    { accessorKey: "startDate", header: "Đến", meta: { label: "Ngày đến" }, cell: ({ getValue }) => fmtDate(getValue() as string) },
    { accessorKey: "endDate", header: "Đi", meta: { label: "Ngày đi" }, cell: ({ getValue }) => fmtDate(getValue() as string) },
    { accessorKey: "pax", header: "Khách", meta: { label: "Số khách", align: "right", total: (r) => r.reduce((t, x) => t + x.pax, 0) } },
    { accessorKey: "nationality", header: "Quốc tịch", meta: { label: "Quốc tịch" } },
    { accessorKey: "status", header: "Booking", meta: { label: "Trạng thái booking" }, cell: ({ row }) => <BookingStatusBadge s={row.original.status} /> },
    { accessorKey: "opsStatus", header: "Điều hành", meta: { label: "Trạng thái điều hành" }, cell: ({ row }) => <OpsStatusBadge s={row.original.opsStatus} /> },
    { accessorKey: "price", header: "Giá bán", meta: { label: "Giá bán", align: "right", total: sum("price") }, cell: ({ getValue }) => money(getValue() as number) },
    { accessorKey: "airfare", header: "Vé MB", meta: { label: "Vé MB (bán)", align: "right", total: sum("airfare") }, cell: ({ getValue }) => money(getValue() as number) },
    { accessorKey: "cost", header: "Chi phí", meta: { label: "Chi phí (phiếu điều tour)", align: "right", total: sum("cost") }, cell: ({ getValue }) => money(getValue() as number) },
  ];
  if (showFinance) {
    columns.push(
      { accessorKey: "profit", header: "Lợi nhuận", meta: { label: "Lợi nhuận", align: "right", total: sum("profit") }, cell: ({ getValue }) => money(getValue() as number | null) },
      {
        accessorKey: "margin",
        header: "Margin",
        meta: {
          label: "Margin",
          align: "right",
          total: (r) => {
            const p = r.reduce((t, x) => t + x.price, 0);
            const pr = r.reduce((t, x) => t + (x.profit ?? 0), 0);
            return pct(p ? (pr / p) * 100 : null);
          },
        },
        cell: ({ row }) => (
          <span className={cn(row.original.marginFlag === "HIGH" && "font-medium text-amber-600", row.original.marginFlag === "LOW" && "font-medium text-rose-600")}>
            {pct(row.original.margin)}
          </span>
        ),
      },
      { accessorKey: "paid", header: "Đã thu", meta: { label: "Đã thu", align: "right", total: sum("paid") }, cell: ({ getValue }) => money(getValue() as number) },
      {
        accessorKey: "receivable",
        header: "Còn phải thu",
        meta: { label: "Còn phải thu", align: "right", total: sum("receivable") },
        cell: ({ getValue }) => <span className={cn((getValue() as number) > 0 && "text-amber-700")}>{money(getValue() as number)}</span>,
      },
      {
        accessorKey: "commissionMonth",
        header: "Tháng HH",
        meta: { label: "Tháng hoa hồng" },
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            {fmtMonth(row.original.commissionMonth)}
            {row.original.commissionState === "FINAL" ? <ToneBadge t="green">Chốt</ToneBadge> : row.original.commissionState === "ESTIMATED" ? <ToneBadge t="amber">Tạm</ToneBadge> : null}
          </div>
        ),
      },
    );
  }

  return (
    <DataTable
      storageKey="bookings"
      columns={columns}
      data={rows}
      showTotals
      rowHref={(r) => r.href}
      searchText={(r) => `${r.code} ${r.customerName} ${r.salesName} ${r.nationality}`}
      searchPlaceholder="Tìm code, tên khách…"
      initialSorting={[{ id: "startDate", desc: false }]}
      initialHidden={{ salesId: showSales, closedAt: false, nationality: false, airfare: false, paid: false }}
      facets={[
        { columnId: "status", label: "Booking", options: BOOKING_STATUSES.map((s) => ({ value: s, label: BOOKING_STATUS_LABEL[s] })) },
        { columnId: "opsStatus", label: "Điều hành", options: OPS_STATUSES.map((s) => ({ value: s, label: OPS_STATUS_LABEL[s] })) },
        ...(showSales ? [{ columnId: "salesId", label: "Sales", options: salesOptions }] : []),
        ...(showFinance ? [{ columnId: "commissionMonth", label: "Tháng HH", options: months.map((m) => ({ value: m, label: fmtMonth(m) })) }] : []),
      ]}
    />
  );
}
