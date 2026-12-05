"use client";

import { nationalityOptions } from "@/lib/domain/countries";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/data-table";
import { CustomerKindBadge, ToneBadge } from "@/components/status-badge";
import { CUSTOMER_KIND_LABEL, type CustomerKind } from "@/lib/domain/customer";
import { fmtDate } from "@/lib/domain/dates";
import { money } from "@/lib/format";

export interface CustomerRow {
  id: string;
  name: string;
  phone: string;
  email: string;
  nationality: string;
  trips: number;
  booked: number;
  kind: CustomerKind;
  revenue: number;
  lastAt: string;
}

export function CustomersTable({ rows }: { rows: CustomerRow[] }) {
  const columns: ColumnDef<CustomerRow, unknown>[] = [
    {
      accessorKey: "name",
      header: "Khách hàng",
      enableHiding: false,
      meta: { label: "Khách hàng" },
      cell: ({ row }) => (
        <div className="min-w-48">
          <Link href={`/customers/${row.original.id}`} className="font-medium hover:underline">{row.original.name}</Link>
          <div className="text-xs text-muted-foreground">{[row.original.phone, row.original.email].filter(Boolean).join(" · ")}</div>
        </div>
      ),
    },
    {
      accessorKey: "kind",
      header: "Loại",
      meta: { label: "Lead / Khách hàng" },
      cell: ({ row }) => <CustomerKindBadge kind={row.original.kind} />,
    },
    { accessorKey: "nationality", header: "Quốc tịch", meta: { label: "Quốc tịch" } },
    {
      accessorKey: "trips",
      header: "Chuyến",
      meta: { label: "Số chuyến", align: "right" },
      cell: ({ row }) => (row.original.trips > 1 ? <ToneBadge t="violet">{row.original.trips}</ToneBadge> : row.original.trips),
    },
    { accessorKey: "booked", header: "Đã đi / chốt", meta: { label: "Đã chốt", align: "right" } },
    { accessorKey: "revenue", header: "Doanh thu", meta: { label: "Doanh thu", align: "right", total: (r) => money(r.reduce((t, x) => t + x.revenue, 0)) }, cell: ({ getValue }) => money(getValue() as number) },
    { accessorKey: "lastAt", header: "Liên hệ gần nhất", meta: { label: "Liên hệ gần nhất" }, cell: ({ getValue }) => fmtDate(getValue() as string) },
  ];
  return (
    <DataTable
      storageKey="customers"
      columns={columns}
      data={rows}
      showTotals
      rowHref={(r) => `/customers/${r.id}`}
      searchText={(r) => `${r.name} ${r.phone} ${r.email} ${r.nationality}`}
      searchPlaceholder="Tìm tên, SĐT, email…"
      facets={[
        { columnId: "kind", label: "Loại", options: (Object.keys(CUSTOMER_KIND_LABEL) as CustomerKind[]).map((k) => ({ value: k, label: CUSTOMER_KIND_LABEL[k] })) },
        { columnId: "nationality", label: "Quốc tịch", options: nationalityOptions(rows.map((r) => r.nationality)) },
      ]}
      initialSorting={[{ id: "lastAt", desc: true }]}
    />
  );
}
