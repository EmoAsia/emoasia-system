"use client";

import { nationalityOptions } from "@/lib/domain/countries";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import { DataTable, type QuickFilter, type SummaryCtl } from "@/components/data-table";
import { PeriodCountsBar, SumCard, SumGrid } from "@/components/summary-cards";
import { periodCounts } from "@/lib/domain/period";
import { BookingStatusBadge, OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import type { CommissionState } from "@/lib/domain/commission";
import { fmtDate, fmtMonth } from "@/lib/domain/dates";
import type { MarginFlag } from "@/lib/domain/finance";
import { BOOKING_STATUS_LABEL, OPS_STATUS_LABEL } from "@/lib/domain/labels";
import { BOOKING_STATUSES, OPS_STATUSES, type BookingStatus, type OpsStatus } from "@/lib/domain/types";
import { money, moneyShort, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface BookingRow {
  id: string;
  /** Link trang chuyến đi (request gốc) hoặc trang booking */
  href: string;
  bookingNo: string;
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
  landTourVN: number;
  landTourIntl: number;
  airfare: number;
  /** "none" khi chưa giao người điều hành */
  opsOwnerId: string;
  opsOwnerName: string;
  /** Hạn chốt dịch vụ (cut-off), "" nếu chưa có */
  cutOffDate: string;
  /** Lưu ý khác của điều hành */
  otherNotes: string;
  cost: number;
  profit: number | null;
  margin: number | null;
  marginFlag: MarginFlag;
  paid: number;
  receivable: number;
  commissionMonth: string;
  commissionState: CommissionState;
}

const total = (rows: BookingRow[], k: keyof BookingRow) => rows.reduce((t, r) => t + (Number(r[k]) || 0), 0);
const sum = (k: keyof BookingRow) => (rows: BookingRow[]) => money(total(rows, k));

/** Lọc theo tháng (YYYY-MM) của một cột ngày */
const monthFilter: FilterFn<BookingRow> = (row, columnId, value) => {
  if (value === undefined || value === "__all") return true;
  return String(row.getValue(columnId) ?? "").startsWith(String(value));
};

const TABS = [
  { id: "active", label: "Sắp đi & đang đi" },
  { id: "upcoming", label: "Sắp đi" },
  { id: "ongoing", label: "Đang đi" },
  { id: "finished", label: "Đã kết thúc" },
  { id: "cancelled", label: "Huỷ" },
  { id: "all", label: "Tất cả" },
] as const;
type TabId = (typeof TABS)[number]["id"];
const TAB_KEY = "dt:bookings:tab";

function inTab(r: BookingRow, tab: TabId, today: string): boolean {
  const cancelled = r.status === "CANCELLED";
  switch (tab) {
    case "all":
      return true;
    case "cancelled":
      return cancelled;
    case "upcoming":
      return !cancelled && r.startDate > today;
    case "ongoing":
      return !cancelled && r.startDate <= today && r.endDate >= today;
    case "active":
      return !cancelled && r.endDate >= today;
    case "finished":
      return !cancelled && r.endDate < today;
  }
}

/** Hạn cut-off: đỏ khi đã qua mà chưa chốt, cam khi còn ≤ 7 ngày */
export function CutOff({ date, done, today }: { date: string; done: boolean; today: string }) {
  if (!date) return null;
  const left = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  const tone = done ? "text-muted-foreground" : left < 0 ? "font-medium text-rose-600" : left <= 7 ? "font-medium text-amber-700" : "";
  return (
    <span className={cn("whitespace-nowrap tabular-nums", tone)} title={done ? "Đã chốt" : left < 0 ? `Quá cut-off ${-left} ngày` : `Còn ${left} ngày`}>
      {fmtDate(date)}
    </span>
  );
}

const live = (r: BookingRow) => r.status !== "CANCELLED";
function quickFilters(today: string): QuickFilter<BookingRow>[] {
  return [
    { key: "deposit", label: "Chưa cọc", test: (r) => r.status === "PENDING" },
    { key: "cutoff", label: "Quá cut-off", test: (r) => live(r) && !!r.cutOffDate && r.cutOffDate < today && r.opsStatus !== "COMPLETED" },
    { key: "noops", label: "Chưa giao điều hành", test: (r) => live(r) && r.opsOwnerId === "none" && r.endDate >= today },
    { key: "receivable", label: "Còn phải thu", test: (r) => r.receivable > 0 },
  ];
}

/** Dòng tổng theo bộ lọc hiện tại (giống dòng 1 file Manage Bookings) + ô việc cần xử lý (bấm để lọc) */
function Summary({ rows, all, today, ctl, showFinance }: { rows: BookingRow[]; all: BookingRow[]; today: string; ctl: SummaryCtl; showFinance: boolean }) {
  const price = total(rows, "price");
  const withProfit = rows.filter((r) => r.profit !== null);
  const profit = total(withProfit, "profit");
  const profitBase = total(withProfit, "price");
  const margin = profitBase ? (profit / profitBase) * 100 : null;
  const paid = total(rows, "paid");
  const receivable = total(rows, "receivable");
  const q = Object.fromEntries(quickFilters(today).map((f) => [f.key, rows.filter(f.test)]));
  return (
    <div className="space-y-2">
      <PeriodCountsBar label="Booking chốt" counts={periodCounts(all.filter(live), (r) => r.closedAt, today)} ctl={ctl} field="closedAt" />
      <SumGrid className="lg:grid-cols-4">
        <SumCard label="Chưa cọc" value={q.deposit.length} tone={q.deposit.length ? "warn" : undefined} quick="deposit" ctl={ctl} />
        <SumCard label="Quá cut-off" value={q.cutoff.length} info="Đã qua hạn chốt dịch vụ mà điều hành chưa chốt xong" tone={q.cutoff.length ? "bad" : undefined} quick="cutoff" ctl={ctl} />
        <SumCard label="Chưa giao điều hành" value={q.noops.length} tone={q.noops.length ? "warn" : undefined} quick="noops" ctl={ctl} />
        {showFinance ? (
          <SumCard label="Còn phải thu" value={money(receivable)} hint={`${q.receivable.length} booking · đã thu ${money(paid)}${price ? ` (${pct((paid / price) * 100)})` : ""}`} tone={receivable > 0 ? "warn" : undefined} quick="receivable" ctl={ctl} />
        ) : (
          <SumCard label="Còn phải thu" value={q.receivable.length} hint="booking" quick="receivable" ctl={ctl} />
        )}
      </SumGrid>
      <SumGrid className={showFinance ? "lg:grid-cols-4" : "lg:max-w-md lg:grid-cols-2"}>
        <SumCard label="Booking" value={rows.length.toLocaleString("vi-VN")} />
        <SumCard label="Số khách" value={total(rows, "pax").toLocaleString("vi-VN")} />
        {showFinance && (
          <>
            <SumCard
              label="Tổng giá bán"
              value={money(price)}
              hint={`VN ${moneyShort(total(rows, "landTourVN"))} · NN ${moneyShort(total(rows, "landTourIntl"))} · Vé ${moneyShort(total(rows, "airfare"))}`}
            />
            <SumCard label="Lợi nhuận" value={money(profit)} hint={`Tỷ suất ${pct(margin)} · chi phí ${moneyShort(total(rows, "cost"))}`} tone={profit < 0 ? "bad" : undefined} />
          </>
        )}
      </SumGrid>
    </div>
  );
}

export function BookingsTable({
  rows,
  salesOptions,
  months,
  closedMonths,
  opsOwnerOptions,
  today,
  showSales,
  showFinance,
}: {
  rows: BookingRow[];
  salesOptions: { value: string; label: string }[];
  months: string[];
  closedMonths: string[];
  opsOwnerOptions: { value: string; label: string }[];
  today: string;
  showSales: boolean;
  showFinance: boolean;
}) {
  const [tab, setTab] = useState<TabId>("active");
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(TAB_KEY) as TabId | null;
      if (v && TABS.some((t) => t.id === v)) setTab(v);
    } catch {
      /* bỏ qua */
    }
  }, []);
  const pickTab = (t: TabId) => {
    setTab(t);
    try {
      window.localStorage.setItem(TAB_KEY, t);
    } catch {
      /* bỏ qua */
    }
  };
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.id, rows.filter((r) => inTab(r, t.id, today)).length])) as Record<TabId, number>, [rows, today]);
  const data = useMemo(() => rows.filter((r) => inTab(r, tab, today)), [rows, tab, today]);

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
          <div className="text-xs text-muted-foreground"><span className="font-mono">{row.original.bookingNo}</span> · {row.original.customerName}</div>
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
    {
      accessorKey: "closedAt",
      header: "Ngày chốt",
      filterFn: monthFilter,
      meta: { label: "Ngày chốt" },
      cell: ({ getValue }) => fmtDate(getValue() as string),
    },
    {
      accessorKey: "startDate",
      header: "Đến",
      meta: { label: "Ngày đến" },
      cell: ({ getValue }) => fmtDate(getValue() as string),
    },
    {
      accessorKey: "endDate",
      header: "Đi",
      meta: { label: "Ngày đi" },
      cell: ({ getValue }) => fmtDate(getValue() as string),
    },
    {
      accessorKey: "pax",
      header: "Khách",
      meta: {
        label: "Số khách",
        align: "right",
        total: (r) => r.reduce((t, x) => t + x.pax, 0),
      },
    },
    {
      accessorKey: "nationality",
      header: "Quốc tịch",
      meta: { label: "Quốc tịch" },
    },
    {
      accessorKey: "status",
      header: "Booking",
      meta: { label: "Trạng thái booking" },
      cell: ({ row }) => <BookingStatusBadge s={row.original.status} />,
    },
    {
      accessorKey: "opsStatus",
      header: "Điều hành",
      meta: { label: "Trạng thái điều hành" },
      cell: ({ row }) => <OpsStatusBadge s={row.original.opsStatus} />,
    },
    {
      accessorKey: "cutOffDate",
      header: "Cut-off",
      meta: { label: "Cut-off" },
      sortingFn: (a, b) => (a.original.cutOffDate || "9999").localeCompare(b.original.cutOffDate || "9999"),
      cell: ({ row }) => <CutOff date={row.original.cutOffDate} done={row.original.opsStatus === "COMPLETED"} today={today} />,
    },
    {
      accessorKey: "otherNotes",
      header: "Lưu ý khác",
      meta: { label: "Lưu ý khác" },
      enableSorting: false,
      cell: ({ row }) =>
        row.original.otherNotes ? (
          <div className="line-clamp-2 max-w-60 min-w-40 text-xs whitespace-pre-line" title={row.original.otherNotes}>
            {row.original.otherNotes}
          </div>
        ) : null,
    },
    {
      accessorKey: "opsOwnerId",
      header: "Người điều hành",
      meta: { label: "Người điều hành" },
      sortingFn: (a, b) => a.original.opsOwnerName.localeCompare(b.original.opsOwnerName, "vi"),
      cell: ({ row }) => <span className="whitespace-nowrap">{row.original.opsOwnerName || <span className="text-muted-foreground">Chưa giao</span>}</span>,
    },
    {
      accessorKey: "price",
      header: "Giá bán",
      meta: { label: "Giá bán", align: "right", total: sum("price") },
      cell: ({ getValue }) => money(getValue() as number),
    },
    {
      accessorKey: "airfare",
      header: "Vé MB",
      meta: { label: "Vé MB (bán)", align: "right", total: sum("airfare") },
      cell: ({ getValue }) => money(getValue() as number),
    },
    {
      accessorKey: "cost",
      header: "Chi phí",
      meta: {
        label: "Chi phí (phiếu điều tour)",
        align: "right",
        total: sum("cost"),
      },
      cell: ({ getValue }) => money(getValue() as number),
    },
  ];
  if (showFinance) {
    columns.push(
      {
        accessorKey: "profit",
        header: "Lợi nhuận",
        meta: { label: "Lợi nhuận", align: "right", total: sum("profit") },
        cell: ({ getValue }) => money(getValue() as number | null),
      },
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
          <span className={cn(row.original.marginFlag === "HIGH" && "font-medium text-amber-600", row.original.marginFlag === "LOW" && "font-medium text-rose-600")}>{pct(row.original.margin)}</span>
        ),
      },
      {
        accessorKey: "paid",
        header: "Đã thu",
        meta: { label: "Đã thu", align: "right", total: sum("paid") },
        cell: ({ getValue }) => money(getValue() as number),
      },
      {
        accessorKey: "receivable",
        header: "Còn phải thu",
        meta: {
          label: "Còn phải thu",
          align: "right",
          total: sum("receivable"),
        },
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
    <div className="space-y-3">
      <div role="tablist" aria-label="Nhóm booking" className="flex gap-1 overflow-x-auto border-b">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => pickTab(t.id)}
            className={cn(
              "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
              tab === t.id ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            <span className={cn("rounded-full px-1.5 text-xs tabular-nums", tab === t.id ? "bg-primary/10 text-primary" : "bg-muted")}>{counts[t.id]}</span>
          </button>
        ))}
      </div>
      <DataTable
        storageKey="bookings"
        columns={columns}
        data={data}
        summary={(r, ctl) => <Summary rows={r} all={rows} today={today} ctl={ctl} showFinance={showFinance} />}
        period={{
          today,
          fields: [
            { key: "startDate", label: "Ngày đến", date: (r) => r.startDate, dir: "future" },
            { key: "closedAt", label: "Ngày chốt", date: (r) => r.closedAt },
          ],
        }}
        quickFilters={quickFilters(today)}
        showTotals
        rowHref={(r) => r.href}
        searchText={(r) => `${r.bookingNo} ${r.code} ${r.customerName} ${r.salesName} ${r.nationality} ${r.otherNotes}`}
        searchPlaceholder="Tìm số booking, code, tên khách…"
        initialSorting={[{ id: "startDate", desc: false }]}
        initialHidden={{
          salesId: showSales,
          closedAt: false,
          nationality: false,
          airfare: false,
          paid: false,
          opsOwnerId: false,
        }}
        facets={[
          {
            columnId: "status",
            label: "Booking",
            options: BOOKING_STATUSES.map((s) => ({
              value: s,
              label: BOOKING_STATUS_LABEL[s],
            })),
          },
          {
            columnId: "opsStatus",
            label: "Điều hành",
            options: OPS_STATUSES.map((s) => ({
              value: s,
              label: OPS_STATUS_LABEL[s],
            })),
          },
          ...(showSales ? [{ columnId: "salesId", label: "Sales", options: salesOptions }] : []),
          { columnId: "nationality", label: "Quốc tịch", options: nationalityOptions(rows.map((r) => r.nationality)) },
          {
            columnId: "opsOwnerId",
            label: "Người điều hành",
            options: opsOwnerOptions,
          },
          {
            columnId: "closedAt",
            label: "Tháng chốt",
            options: closedMonths.map((m) => ({
              value: m,
              label: fmtMonth(m),
            })),
          },
          ...(showFinance
            ? [
                {
                  columnId: "commissionMonth",
                  label: "Tháng HH",
                  options: months.map((m) => ({
                    value: m,
                    label: fmtMonth(m),
                  })),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
