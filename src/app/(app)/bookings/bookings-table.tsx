"use client";

import { nationalityOptions } from "@/lib/domain/countries";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import { DataTable } from "@/components/data-table";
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

/** Hạn cut-off: đỏ khi đã qua mà chưa điều xong, cam khi còn ≤ 7 ngày */
export function CutOff({ date, done, today }: { date: string; done: boolean; today: string }) {
  if (!date) return null;
  const left = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  const tone = done ? "text-muted-foreground" : left < 0 ? "font-medium text-rose-600" : left <= 7 ? "font-medium text-amber-700" : "";
  return (
    <span className={cn("whitespace-nowrap tabular-nums", tone)} title={done ? "Đã điều xong" : left < 0 ? `Quá cut-off ${-left} ngày` : `Còn ${left} ngày`}>
      {fmtDate(date)}
    </span>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "amber" | "rose" | "green" }) {
  return (
    <div className="min-w-0 rounded-lg border bg-card px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("truncate text-lg font-semibold tabular-nums", tone === "amber" && "text-amber-700", tone === "rose" && "text-rose-600", tone === "green" && "text-emerald-700")}>{value}</div>
      {sub && <div className="truncate text-[11px] text-muted-foreground tabular-nums">{sub}</div>}
    </div>
  );
}

/** Dòng tổng theo bộ lọc hiện tại (giống dòng 1 file Manage Bookings) */
function Summary({ rows, showFinance }: { rows: BookingRow[]; showFinance: boolean }) {
  const price = total(rows, "price");
  const withProfit = rows.filter((r) => r.profit !== null);
  const profit = total(withProfit, "profit");
  const profitBase = total(withProfit, "price");
  const margin = profitBase ? (profit / profitBase) * 100 : null;
  const paid = total(rows, "paid");
  const receivable = total(rows, "receivable");
  return (
    <div className={cn("grid grid-cols-2 gap-2 sm:grid-cols-3", showFinance ? "lg:grid-cols-4 2xl:grid-cols-7" : "lg:grid-cols-2 lg:max-w-md")}>
      <Stat label="Booking" value={rows.length.toLocaleString("vi-VN")} />
      <Stat label="Số khách" value={total(rows, "pax").toLocaleString("vi-VN")} />
      {showFinance && (
        <>
          <Stat
            label="Tổng giá bán"
            value={money(price)}
            sub={`VN ${moneyShort(total(rows, "landTourVN"))} · NN ${moneyShort(total(rows, "landTourIntl"))} · Vé ${moneyShort(total(rows, "airfare"))}`}
          />
          <Stat label="Chi phí" value={money(total(rows, "cost"))} />
          <Stat label="Lợi nhuận" value={money(profit)} sub={`Tỷ suất ${pct(margin)}`} tone={profit < 0 ? "rose" : undefined} />
          <Stat label="Đã thu" value={money(paid)} sub={price ? `${pct((paid / price) * 100)} giá bán` : undefined} tone="green" />
          <Stat label="Còn phải thu" value={money(receivable)} tone={receivable > 0 ? "amber" : undefined} />
        </>
      )}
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
        summary={(r) => <Summary rows={r} showFinance={showFinance} />}
        showTotals
        rowHref={(r) => r.href}
        searchText={(r) => `${r.code} ${r.customerName} ${r.salesName} ${r.nationality} ${r.otherNotes}`}
        searchPlaceholder="Tìm code, tên khách…"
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
