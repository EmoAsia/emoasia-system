"use client";

import { nationalityOptions } from "@/lib/domain/countries";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable, type QuickFilter, type SummaryCtl } from "@/components/data-table";
import { CustomerKindBadge, ToneBadge } from "@/components/status-badge";
import { SumCard, SumGrid } from "@/components/summary-cards";
import { CUSTOMER_KIND_LABEL, customerHistory, type CustomerKind } from "@/lib/domain/customer";
import { fmtDate } from "@/lib/domain/dates";
import { inPeriod, periodRange } from "@/lib/domain/period";
import { money, moneyShort } from "@/lib/format";

export interface CustomerRow {
  id: string;
  name: string;
  phone: string;
  email: string;
  nationality: string;
  requests: number;
  /** Booking không huỷ */
  bookings: number;
  /** Đại lý gửi khách: số request, booking gồm cả chuyến họ gửi */
  agency: boolean;
  kind: CustomerKind;
  revenue: number;
  /** Nhận request, follow-up, tin nhắn, chat — cái nào sau cùng */
  lastAt: string;
  /** Ngày nhận request đầu tiên = lần đầu liên hệ */
  firstAt: string;
  /** Ngày về của chuyến sau cùng (không tính booking huỷ) */
  lastTrip: string;
  /** Trùng SĐT / email với hồ sơ khác (chỉ người gộp được hồ sơ thấy) */
  duplicate: boolean;
}

/** Khách quay lại = đã đặt từ 2 chuyến; hỏi nhiều lần mà chưa mua thì vẫn là lead */
const isRepeat = (r: CustomerRow) => r.bookings > 1;

function quickFilters(today: string, hasDup: boolean, hasAgency = false): QuickFilter<CustomerRow>[] {
  const month = periodRange("month", today);
  return [
    { key: "new", label: "Khách mới tháng này", test: (r) => inPeriod(r.firstAt, month) },
    { key: "repeat", label: "Khách quay lại", test: (r) => !r.agency && isRepeat(r) },
    ...(hasAgency ? [{ key: "agency", label: "Đại lý", test: (r: CustomerRow) => r.agency }] : []),
    { key: "customer", label: "Đã chốt booking", test: (r) => r.kind === "CUSTOMER" },
    ...(hasDup ? [{ key: "dup", label: "Trùng liên hệ", test: (r: CustomerRow) => r.duplicate }] : []),
  ];
}

function Summary({ rows: all, today, ctl }: { rows: CustomerRow[]; today: string; ctl: SummaryCtl }) {
  // Chuyến đại lý gửi đã tính ở hồ sơ của khách đi tour
  const rows = all.filter((r) => !r.agency);
  const q = Object.fromEntries(quickFilters(today, false).map((f) => [f.key, rows.filter(f.test).length]));
  return (
    <SumGrid className="lg:grid-cols-5">
      <SumCard label="Tổng khách" value={rows.length.toLocaleString("vi-VN")} />
      <SumCard label="Khách mới tháng này" value={q.new} info="Lần đầu liên hệ (request đầu tiên) trong tháng" quick="new" ctl={ctl} />
      <SumCard label="Đã chốt booking" value={q.customer} hint={`${rows.length - q.customer} lead`} quick="customer" ctl={ctl} />
      <SumCard label="Khách quay lại" value={q.repeat} info="Đã đặt từ 2 booking (không tính booking huỷ)" quick="repeat" ctl={ctl} />
      <SumCard label="Doanh thu" value={moneyShort(rows.reduce((t, r) => t + r.revenue, 0))} />
    </SumGrid>
  );
}

/** Điện thoại: 1 khách 1 thẻ */
function CustomerCard({ r }: { r: CustomerRow }) {
  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/customers/${r.id}`} className="block truncate font-medium hover:underline">{r.name}</Link>
          <div className="truncate text-xs text-muted-foreground">{[r.phone, r.email].filter(Boolean).join(" · ") || "Chưa có liên hệ"}</div>
        </div>
        <span className="flex shrink-0 flex-col items-end gap-1">{r.agency ? <ToneBadge t="violet">Đại lý</ToneBadge> : <CustomerKindBadge kind={r.kind} />}{r.duplicate && <ToneBadge t="amber">Trùng liên hệ</ToneBadge>}</span>
      </div>
      <div className="flex items-center justify-between gap-3 border-t pt-2 text-xs text-muted-foreground">
        <span className="truncate">{[customerHistory(r), r.nationality].filter(Boolean).join(" · ")}</span>
        {r.lastAt && <span className="shrink-0">liên hệ {fmtDate(r.lastAt)}</span>}
      </div>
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
          <span className="flex items-center gap-2">
            <Link href={`/customers/${row.original.id}`} className="font-medium hover:underline">{row.original.name}</Link>
            {row.original.agency && <ToneBadge t="violet">Đại lý</ToneBadge>}
            {row.original.duplicate && <ToneBadge t="amber">Trùng liên hệ</ToneBadge>}
          </span>
          <div className="text-xs text-muted-foreground">{[row.original.phone, row.original.email].filter(Boolean).join(" · ")}</div>
        </div>
      ),
    },
    {
      accessorKey: "kind",
      header: "Loại",
      meta: { label: "Lead / Khách hàng" },
      cell: ({ row }) => (row.original.agency ? null : <CustomerKindBadge kind={row.original.kind} />),
    },
    { accessorKey: "nationality", header: "Quốc tịch", meta: { label: "Quốc tịch" } },
    { accessorKey: "requests", header: "Request", meta: { label: "Request", align: "right" }, cell: ({ getValue }) => (getValue() as number) || <span className="text-muted-foreground">Chưa có</span> },
    {
      accessorKey: "bookings",
      header: "Booking",
      meta: { label: "Booking", align: "right" },
      cell: ({ row }) => (isRepeat(row.original) ? <ToneBadge t="violet">{row.original.bookings}</ToneBadge> : row.original.bookings),
    },
    { accessorKey: "revenue", header: "Doanh thu", meta: { label: "Doanh thu", align: "right", total: (r) => money(r.reduce((t, x) => t + (x.agency ? 0 : x.revenue), 0)) }, cell: ({ getValue }) => money(getValue() as number) },
    { accessorKey: "lastTrip", header: "Chuyến gần nhất", meta: { label: "Chuyến gần nhất" }, cell: ({ getValue }) => (getValue() ? <>về {fmtDate(getValue() as string)}</> : "—") },
    { accessorKey: "lastAt", header: "Liên hệ gần nhất", meta: { label: "Liên hệ gần nhất" }, cell: ({ getValue }) => fmtDate(getValue() as string) || "—" },
  ];
  return (
    <DataTable
      storageKey="customers"
      columns={columns}
      data={rows}
      showTotals
      summary={(r, ctl) => <Summary rows={r} today={today} ctl={ctl} />}
      quickFilters={quickFilters(today, rows.some((r) => r.duplicate), rows.some((r) => r.agency))}
      mobileCard={(r) => <CustomerCard r={r} />}
      period={{
        today,
        fields: [
          { key: "firstAt", label: "Lần đầu liên hệ", date: (r) => r.firstAt },
          { key: "lastAt", label: "Liên hệ gần nhất", date: (r) => r.lastAt },
          { key: "lastTrip", label: "Ngày về chuyến gần nhất", date: (r) => r.lastTrip },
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
