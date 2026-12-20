"use client";

import { nationalityOptions } from "@/lib/domain/countries";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable, type QuickFilter, type SummaryCtl } from "@/components/data-table";
import { PeriodCountsBar, SumCard, SumGrid } from "@/components/summary-cards";
import { periodCounts, periodRange, inPeriod } from "@/lib/domain/period";
import { CustomerKindBadge, ToneBadge } from "@/components/status-badge";
import { CUSTOMER_KIND_LABEL, type CustomerKind } from "@/lib/domain/customer";
import { fmtDate } from "@/lib/domain/dates";
import { money, moneyShort } from "@/lib/format";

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
  /** Ngày nhận request đầu tiên = lần đầu liên hệ */
  firstAt: string;
}

function quickFilters(today: string): QuickFilter<CustomerRow>[] {
  const month = periodRange("month", today);
  return [
    { key: "new", label: "Khách mới tháng này", test: (r) => inPeriod(r.firstAt, month) },
    { key: "repeat", label: "Khách quay lại", test: (r) => r.trips > 1 },
    { key: "customer", label: "Đã chốt booking", test: (r) => r.kind === "CUSTOMER" },
  ];
}

function Summary({ rows, all, today, ctl }: { rows: CustomerRow[]; all: CustomerRow[]; today: string; ctl: SummaryCtl }) {
  const q = Object.fromEntries(quickFilters(today).map((f) => [f.key, rows.filter(f.test).length]));
  return (
    <div className="space-y-2">
      <PeriodCountsBar label="Khách mới" counts={periodCounts(all, (r) => r.firstAt, today)} ctl={ctl} field="firstAt" />
      <SumGrid className="lg:grid-cols-5">
        <SumCard label="Tổng khách" value={rows.length.toLocaleString("vi-VN")} />
        <SumCard label="Khách mới tháng này" value={q.new} info="Lần đầu liên hệ (request đầu tiên) trong tháng" quick="new" ctl={ctl} />
        <SumCard label="Đã chốt booking" value={q.customer} hint={`${rows.length - q.customer} lead`} quick="customer" ctl={ctl} />
        <SumCard label="Khách quay lại" value={q.repeat} info="Có từ 2 chuyến (request) trở lên" quick="repeat" ctl={ctl} />
        <SumCard label="Doanh thu" value={moneyShort(rows.reduce((t, r) => t + r.revenue, 0))} />
      </SumGrid>
    </div>
  );
}

export function CustomersTable({ packed, today }: { packed: PackedRows<CustomerRow>; today: string }) {
  const rows = unpackRows(packed);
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
      summary={(r, ctl) => <Summary rows={r} all={rows} today={today} ctl={ctl} />}
      quickFilters={quickFilters(today)}
      period={{
        today,
        fields: [
          { key: "firstAt", label: "Lần đầu liên hệ", date: (r) => r.firstAt },
          { key: "lastAt", label: "Liên hệ gần nhất", date: (r) => r.lastAt },
        ],
      }}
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
