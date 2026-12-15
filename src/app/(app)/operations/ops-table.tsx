"use client";

import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable, type QuickFilter, type SummaryCtl } from "@/components/data-table";
import { ListTabs, useListTab } from "@/components/list-tabs";
import { SumCard, SumGrid } from "@/components/summary-cards";
import { OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import { fmtDate } from "@/lib/domain/dates";
import { OPS_STATUS_LABEL } from "@/lib/domain/labels";
import { OPS_STATUSES, type OpsStatus } from "@/lib/domain/types";
import { money, moneyShort } from "@/lib/format";

export interface OpsRow {
  id: string;
  bookingNo: string;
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
  ownerId: string;
  cutOffDate: string;
  today: string;
  ownerName: string;
}

const PHASE = { UPCOMING: "Sắp chạy", RUNNING: "Đang chạy", ENDED: "Đã kết thúc" } as const;

const TABS = [
  { id: "active", label: "Sắp chạy & đang chạy" },
  { id: "UPCOMING", label: "Sắp chạy" },
  { id: "RUNNING", label: "Đang chạy" },
  { id: "ENDED", label: "Đã kết thúc" },
  { id: "all", label: "Tất cả" },
] as const;
type TabId = (typeof TABS)[number]["id"];
const inTab = (r: OpsRow, t: TabId) => t === "all" || (t === "active" ? r.phase !== "ENDED" : r.phase === t);

const QUICK: QuickFilter<OpsRow>[] = [
  { key: "soon", label: "Khởi hành 7 ngày tới", test: (r) => r.phase === "UPCOMING" && r.daysToStart <= 7 },
  { key: "noowner", label: "Chưa phân công", test: (r) => r.ownerId === "none" && r.phase !== "ENDED" },
  { key: "pending", label: "Có dịch vụ chưa XN", test: (r) => r.pending > 0 },
  { key: "cutoff", label: "Quá cut-off, còn chưa XN", test: (r) => r.phase !== "ENDED" && !!r.cutOffDate && r.cutOffDate < r.today && r.pending > 0 },
  { key: "unclosed", label: "Đã về, chưa hoàn tất", test: (r) => r.phase === "ENDED" && r.opsStatus !== "COMPLETED" },
  { key: "roster", label: "Thiếu danh sách đoàn", test: (r) => r.travellers < r.pax && r.phase !== "ENDED" },
  { key: "due", label: "Còn trả NCC", test: (r) => r.supplierDue > 0 },
];

function Summary({ rows, ctl }: { rows: OpsRow[]; ctl: SummaryCtl }) {
  const q = Object.fromEntries(QUICK.map((f) => [f.key, rows.filter(f.test)]));
  const due = q.due.reduce((t, r) => t + r.supplierDue, 0);
  const pending = q.pending.reduce((t, r) => t + r.pending, 0);
  return (
    <SumGrid>
      <SumCard label="Khởi hành 7 ngày tới" value={q.soon.length} quick="soon" ctl={ctl} />
      <SumCard label="Chưa phân công" value={q.noowner.length} tone={q.noowner.length ? "warn" : undefined} quick="noowner" ctl={ctl} />
      <SumCard label="Dịch vụ chưa xác nhận" value={pending} hint={`${q.pending.length} tour`} tone={pending ? "warn" : undefined} quick="pending" ctl={ctl} />
      <SumCard label="Thiếu danh sách đoàn" value={q.roster.length} tone={q.roster.length ? "warn" : undefined} quick="roster" ctl={ctl} />
      <SumCard label="Còn trả NCC" value={moneyShort(due)} hint={`${q.due.length} tour`} quick="due" ctl={ctl} />
    </SumGrid>
  );
}

export function OpsTable({ rows, owners, today }: { rows: OpsRow[]; owners: { value: string; label: string }[]; today: string }) {
  const [tab, setTab] = useListTab<TabId>("dt:operations:tab", TABS.map((t) => t.id), "active");
  const counts = Object.fromEntries(TABS.map((t) => [t.id, rows.filter((r) => inTab(r, t.id)).length])) as Record<TabId, number>;
  const data = rows.filter((r) => inTab(r, tab));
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
    { accessorKey: "pending", header: "Chưa XN", meta: { label: "Dịch vụ chưa xác nhận", align: "right" }, cell: ({ getValue }) => ((getValue() as number) > 0 ? <span className="font-medium text-amber-600">{getValue() as number}</span> : "0") },
    { accessorKey: "cost", header: "Chi phí", meta: { label: "Chi phí", align: "right", total: (r) => money(r.reduce((t, x) => t + x.cost, 0)) }, cell: ({ getValue }) => money(getValue() as number) },
    { accessorKey: "supplierDue", header: "Còn trả NCC", meta: { label: "Còn trả NCC", align: "right", total: (r) => money(r.reduce((t, x) => t + x.supplierDue, 0)) }, cell: ({ getValue }) => money(getValue() as number) },
    { accessorKey: "ownerId", header: "Phụ trách", meta: { label: "Điều hành phụ trách" }, cell: ({ row }) => row.original.ownerName || <span className="text-amber-600">Chưa phân công</span> },
    { accessorKey: "bkk", header: "BKK", meta: { label: "BKK" } },
  ];
  return (
    <div className="space-y-3">
    <ListTabs label="Nhóm tour" tabs={TABS} value={tab} onChange={setTab} counts={counts} />
    <DataTable
      storageKey="operations"
      columns={columns}
      data={data}
      summary={(r, ctl) => <Summary rows={r} ctl={ctl} />}
      quickFilters={QUICK}
      period={{ today, fields: [{ key: "startDate", label: "Ngày đến", date: (r) => r.startDate, dir: "future" }] }}
      showTotals
      rowHref={(r) => `/bookings/${r.id}/ops`}
      searchText={(r) => `${r.bookingNo} ${r.code} ${r.customerName} ${r.salesName}`}
      initialSorting={[{ id: "startDate", desc: false }]}
      facets={[
        { columnId: "opsStatus", label: "Điều hành", options: OPS_STATUSES.map((s) => ({ value: s, label: OPS_STATUS_LABEL[s] })) },
        { columnId: "ownerId", label: "Phụ trách", options: [{ value: "none", label: "Chưa phân công" }, ...owners] },
      ]}
    />
    </div>
  );
}
