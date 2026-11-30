"use client";

import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/data-table";
import { OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import { fmtDate } from "@/lib/domain/dates";
import { OPS_STATUS_LABEL } from "@/lib/domain/labels";
import { OPS_STATUSES, type OpsStatus } from "@/lib/domain/types";
import { money } from "@/lib/format";

export interface OpsRow {
  id: string;
  code: string;
  customerName: string;
  salesName: string;
  startDate: string;
  endDate: string;
  daysToStart: number;
  pax: number;
  travellers: number;
  opsStatus: OpsStatus;
  bkk: string;
  pending: number;
  cost: number;
  supplierDue: number;
  phase: "UPCOMING" | "RUNNING" | "ENDED";
}

const PHASE = { UPCOMING: "Sắp chạy", RUNNING: "Đang chạy", ENDED: "Đã kết thúc" } as const;

export function OpsTable({ rows }: { rows: OpsRow[] }) {
  const columns: ColumnDef<OpsRow, unknown>[] = [
    {
      accessorKey: "code",
      header: "Code / khách",
      enableHiding: false,
      meta: { label: "Code" },
      cell: ({ row }) => (
        <div className="min-w-52">
          <Link href={`/bookings/${row.original.id}/ops`} className="font-mono text-[13px] font-medium hover:underline">{row.original.code}</Link>
          <div className="text-xs text-muted-foreground">{row.original.customerName} · {row.original.salesName}</div>
        </div>
      ),
    },
    {
      accessorKey: "startDate",
      header: "Đến",
      meta: { label: "Ngày đến" },
      cell: ({ row }) => (
        <div className="whitespace-nowrap">
          {fmtDate(row.original.startDate)}
          {row.original.phase === "UPCOMING" && <div className="text-xs text-muted-foreground">còn {row.original.daysToStart} ngày</div>}
        </div>
      ),
    },
    { accessorKey: "endDate", header: "Đi", meta: { label: "Ngày đi" }, cell: ({ getValue }) => fmtDate(getValue() as string) },
    { accessorKey: "phase", header: "Tour", meta: { label: "Giai đoạn" }, cell: ({ row }) => <ToneBadge t={row.original.phase === "RUNNING" ? "blue" : row.original.phase === "ENDED" ? "gray" : "violet"}>{PHASE[row.original.phase]}</ToneBadge> },
    { accessorKey: "opsStatus", header: "Điều hành", meta: { label: "Trạng thái điều hành" }, cell: ({ row }) => <OpsStatusBadge s={row.original.opsStatus} /> },
    {
      accessorKey: "travellers",
      header: "Đoàn",
      meta: { label: "Danh sách đoàn", align: "right" },
      cell: ({ row }) => <span className={row.original.travellers < row.original.pax ? "text-amber-600" : undefined}>{row.original.travellers}/{row.original.pax}</span>,
    },
    { accessorKey: "pending", header: "Pending", meta: { label: "Dịch vụ Pending", align: "right" }, cell: ({ getValue }) => ((getValue() as number) > 0 ? <span className="font-medium text-amber-600">{getValue() as number}</span> : "0") },
    { accessorKey: "cost", header: "Chi phí", meta: { label: "Chi phí", align: "right", total: (r) => money(r.reduce((t, x) => t + x.cost, 0)) }, cell: ({ getValue }) => money(getValue() as number) },
    { accessorKey: "supplierDue", header: "Còn trả NCC", meta: { label: "Còn trả NCC", align: "right", total: (r) => money(r.reduce((t, x) => t + x.supplierDue, 0)) }, cell: ({ getValue }) => money(getValue() as number) },
    { accessorKey: "bkk", header: "BKK", meta: { label: "BKK" } },
  ];
  return (
    <DataTable
      storageKey="operations"
      columns={columns}
      data={rows}
      showTotals
      rowHref={(r) => `/bookings/${r.id}/ops`}
      searchText={(r) => `${r.code} ${r.customerName} ${r.salesName}`}
      initialSorting={[{ id: "startDate", desc: false }]}
      facets={[
        { columnId: "opsStatus", label: "Điều hành", options: OPS_STATUSES.map((s) => ({ value: s, label: OPS_STATUS_LABEL[s] })) },
        { columnId: "phase", label: "Tour", options: Object.entries(PHASE).map(([value, label]) => ({ value, label })) },
      ]}
    />
  );
}
