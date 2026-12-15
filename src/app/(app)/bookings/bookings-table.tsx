"use client";

import { nationalityOptions } from "@/lib/domain/countries";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import { DataTable, type QuickFilter, type SummaryCtl } from "@/components/data-table";
import { PeriodCountsBar } from "@/components/summary-cards";
import { Meter, Metric, MetricRow, Pill, Seg, type PillTone } from "@/components/lean";
import { periodCounts } from "@/lib/domain/period";
import { BookingStatusBadge, OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import type { CommissionState } from "@/lib/domain/commission";
import { diffDays, fmtDate, fmtMonth } from "@/lib/domain/dates";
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
  /** Tiền của các đợt thanh toán đã quá hạn mà chưa thu */
  overdue: number;
  /** Hạn của đợt quá hạn sớm nhất, "" nếu không có */
  overdueSince: string;
  /** Số dịch vụ trên phiếu điều tour (không tính huỷ) / còn chờ xác nhận */
  servicesTotal: number;
  servicesPending: number;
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

/** Ô số theo bộ lọc hiện tại (bấm để lọc) + đếm booking chốt theo kỳ */
function Summary({ rows, all, today, ctl, showFinance }: { rows: BookingRow[]; all: BookingRow[]; today: string; ctl: SummaryCtl; showFinance: boolean }) {
  const price = total(rows, "price");
  const withProfit = rows.filter((r) => r.profit !== null);
  const profit = total(withProfit, "profit");
  const profitBase = total(withProfit, "price");
  const margin = profitBase ? (profit / profitBase) * 100 : null;
  const paid = total(rows, "paid");
  const receivable = total(rows, "receivable");
  const overdue = total(rows, "overdue");
  const q = Object.fromEntries(quickFilters(today).map((f) => [f.key, rows.filter(f.test)]));
  const nextDeposit = q.deposit.map((r) => r.startDate).filter((d) => d >= today).sort()[0];
  const cutoffPending = total(q.cutoff, "servicesPending");
  const toggle = (k: string) => () => ctl.toggleQuick(k);
  return (
    <div className="space-y-2">
      <MetricRow className="lg:grid-cols-5">
        <Metric label="Booking" value={rows.length.toLocaleString("vi-VN")} unit={`${total(rows, "pax").toLocaleString("vi-VN")} khách`}
          hint={showFinance ? `Giá bán ${moneyShort(price)}${margin != null ? ` · lãi ${pct(margin)}` : ""}` : undefined}
          info={showFinance ? `Lợi nhuận ${money(profit)} · chi phí ${moneyShort(total(rows, "cost"))} · VN ${moneyShort(total(rows, "landTourVN"))} · NN ${moneyShort(total(rows, "landTourIntl"))} · Vé ${moneyShort(total(rows, "airfare"))}` : undefined} />
        <Metric label="Chưa cọc" value={q.deposit.length} tone={q.deposit.length ? "warn" : undefined} hint={nextDeposit ? `gần nhất khởi hành ${fmtDate(nextDeposit).slice(0, 5)}` : undefined} active={ctl.quick === "deposit"} onClick={toggle("deposit")} />
        <Metric label="Quá cut-off" value={q.cutoff.length} tone={q.cutoff.length ? "bad" : undefined} hint={cutoffPending ? `còn ${cutoffPending} dịch vụ chưa xác nhận` : undefined}
          info="Đã qua hạn chốt dịch vụ mà điều hành chưa chốt xong" active={ctl.quick === "cutoff"} onClick={toggle("cutoff")} />
        <Metric label="Chưa giao điều hành" value={q.noops.length} tone={q.noops.length ? "warn" : undefined} active={ctl.quick === "noops"} onClick={toggle("noops")} />
        {showFinance ? (
          <Metric label="Còn phải thu" value={moneyShort(receivable)} tone={receivable > 0 ? "warn" : undefined} active={ctl.quick === "receivable"} onClick={toggle("receivable")}
            hint={<>{q.receivable.length} booking · đã thu {price ? pct((paid / price) * 100) : moneyShort(paid)}{overdue > 0 && <span className="text-rose-600"> · quá hạn {moneyShort(overdue)}</span>}</>}>
            {price > 0 && <Meter parts={[{ value: paid, className: "bg-emerald-600" }, { value: overdue, className: "bg-rose-500" }, { value: Math.max(0, receivable - overdue), className: "bg-transparent" }]} />}
          </Metric>
        ) : (
          <Metric label="Còn phải thu" value={q.receivable.length} unit="booking" active={ctl.quick === "receivable"} onClick={toggle("receivable")} />
        )}
      </MetricRow>
      <PeriodCountsBar label="Booking chốt" counts={periodCounts(all.filter(live), (r) => r.closedAt, today)} ctl={ctl} field="closedAt" />
    </div>
  );
}

/** Giai đoạn: gộp trạng thái booking + điều hành + ngày đi thành 1 nhãn */
function stage(r: BookingRow, today: string): { label: string; tone: PillTone; rank: number } {
  if (r.status === "CANCELLED") return { label: "Đã huỷ", tone: "gray", rank: 9 };
  if (r.opsStatus === "COMPLETED") return { label: "Hoàn tất", tone: "green", rank: 8 };
  if (r.endDate < today) return { label: "Đã kết thúc", tone: "gray", rank: 7 };
  if (r.startDate <= today) return { label: "Đang đi", tone: "violet", rank: 6 };
  const late = !!r.cutOffDate && r.cutOffDate < today;
  if (r.opsStatus === "IN_PROGRESS" && r.servicesPending > 0 && late) return { label: `${r.servicesPending} DV chưa xác nhận`, tone: "red", rank: 0 };
  if (r.status === "PENDING") return { label: "Chưa cọc", tone: "amber", rank: 1 };
  if (r.opsStatus === "NOT_SENT") return { label: "Chưa gửi điều hành", tone: "gray", rank: 2 };
  if (r.servicesTotal > 0) {
    const ok = r.servicesTotal - r.servicesPending;
    return { label: `Đang điều · ${ok}/${r.servicesTotal}`, tone: ok >= r.servicesTotal ? "blue" : "amber", rank: ok >= r.servicesTotal ? 4 : 3 };
  }
  return { label: OPS_STATUS_LABEL[r.opsStatus], tone: "amber", rank: 3 };
}

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** "13 → 17/12" + còn N ngày / đang đi · ngày k/n */
function TripDates({ r, today }: { r: BookingRow; today: string }) {
  if (!r.startDate) return null;
  const sameMonth = r.startDate.slice(0, 7) === r.endDate.slice(0, 7);
  const year = r.endDate.slice(0, 4) !== today.slice(0, 4) ? `/${r.endDate.slice(2, 4)}` : "";
  const until = diffDays(today, r.startDate);
  const len = diffDays(r.startDate, r.endDate) + 1;
  const sub = r.status === "CANCELLED" ? null : until > 0 ? `còn ${until} ngày` : r.endDate >= today ? `đang đi · ngày ${1 - until}/${len}` : null;
  return (
    <div className="whitespace-nowrap tabular-nums" title={`${fmtDate(r.startDate)} → ${fmtDate(r.endDate)}`}>
      {sameMonth ? r.startDate.slice(8, 10) : ddmm(r.startDate)} → {ddmm(r.endDate)}{year}
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** Tiền khách: còn phải thu + thanh đã thu / quá hạn */
function MoneyCell({ r, today }: { r: BookingRow; today: string }) {
  if (r.status === "CANCELLED") return <span className="text-muted-foreground">—</span>;
  const late = r.overdue > 0;
  return (
    <div className="w-32" title={`Đã thu ${money(r.paid)} / ${money(r.price)}`}>
      {r.receivable > 0 ? <b className={cn("font-semibold tabular-nums", late && "text-rose-600")}>còn {moneyShort(r.receivable)}</b> : <span className="text-muted-foreground">đã thu đủ</span>}
      {r.price > 0 && <Meter parts={[{ value: r.paid, className: "bg-emerald-600" }, { value: r.overdue, className: "bg-rose-500" }, { value: Math.max(0, r.receivable - r.overdue), className: "bg-transparent" }]} />}
      {late && r.overdueSince && <div className="mt-0.5 text-xs text-muted-foreground">quá hạn {diffDays(r.overdueSince, today)} ngày</div>}
    </div>
  );
}

/** Cut-off: "quá N ngày" (đỏ) / "dd/mm · còn N ngày" (cam, ≤ 7 ngày) / dd/mm */
function CutOffCell({ r, today }: { r: BookingRow; today: string }) {
  if (!r.cutOffDate) return <span className="text-muted-foreground">—</span>;
  const done = r.opsStatus === "COMPLETED" || r.status === "CANCELLED";
  const left = diffDays(today, r.cutOffDate);
  if (done) return <span className="text-muted-foreground tabular-nums" title={fmtDate(r.cutOffDate)}>{ddmm(r.cutOffDate)}</span>;
  if (left < 0) return <span className="font-medium whitespace-nowrap text-rose-600" title={`Cut-off ${fmtDate(r.cutOffDate)}`}>quá {-left} ngày</span>;
  return (
    <span className={cn("whitespace-nowrap tabular-nums", left <= 7 && "font-medium text-amber-700")} title={fmtDate(r.cutOffDate)}>
      {ddmm(r.cutOffDate)}{left <= 7 && ` · ${left === 0 ? "hôm nay" : `còn ${left} ngày`}`}
    </span>
  );
}

const initials = (name: string) => name.replace(/\(.*\)/, "").trim().split(/\s+/).filter(Boolean).slice(-2).map((w) => w[0]).join("").toUpperCase();
function Av({ name, label, warn }: { name: string; label: string; warn?: boolean }) {
  return (
    <span title={`${label}: ${name || "Chưa giao"}`} aria-label={`${label}: ${name || "Chưa giao"}`}
      className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold", warn ? "bg-amber-50 text-amber-700" : "bg-sky-50 text-sky-800")}>
      {name ? initials(name) : "?"}
    </span>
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
      // Link từ trang khác: ?tab=<id> (không ghi nhớ)
      const u = new URLSearchParams(window.location.search).get("tab") as TabId | null;
      if (u && TABS.some((t) => t.id === u)) return setTab(u);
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
      header: "Khách",
      enableHiding: false,
      meta: { label: "Khách / code" },
      cell: ({ row }) => (
        <div className="max-w-72 min-w-48">
          <Link href={row.original.href} className="block truncate font-medium hover:underline">
            {row.original.customerName}
          </Link>
          <div className="truncate font-mono text-xs text-muted-foreground">{row.original.bookingNo} · {row.original.code}</div>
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
      header: "Ngày",
      meta: { label: "Ngày đi → về" },
      cell: ({ row }) => <TripDates r={row.original} today={today} />,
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
      id: "stage",
      accessorFn: (r) => stage(r, today).rank,
      header: "Giai đoạn",
      meta: { label: "Giai đoạn" },
      cell: ({ row }) => {
        const st = stage(row.original, today);
        return <Pill tone={st.tone}>{st.label}</Pill>;
      },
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
      cell: ({ row }) => <CutOffCell r={row.original} today={today} />,
    },
    {
      id: "owners",
      accessorFn: (r) => r.salesName,
      header: "Phụ trách",
      meta: { label: "Phụ trách (sales · điều hành)" },
      cell: ({ row }) => {
        const r = row.original;
        return (
          <div className="flex items-center gap-1">
            <Av name={r.salesName} label="Sales" />
            {r.supportName && <Av name={r.supportName} label="Sales hỗ trợ" />}
            {r.status !== "CANCELLED" && (r.opsOwnerName || r.endDate >= today) && <Av name={r.opsOwnerName} label="Điều hành" warn={!r.opsOwnerName} />}
          </div>
        );
      },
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
    // Tiền khách (còn phải thu + thanh đã thu) đứng ngay sau Giai đoạn
    columns.splice(columns.findIndex((c) => c.id === "stage") + 1, 0, {
      accessorKey: "receivable",
      header: "Tiền khách",
      meta: { label: "Tiền khách (còn phải thu)", total: sum("receivable") },
      cell: ({ row }) => <MoneyCell r={row.original} today={today} />,
    });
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
      <Seg label="Nhóm booking" value={tab} onChange={pickTab} className="max-w-full overflow-x-auto"
        options={TABS.map((t) => ({ id: t.id, label: <>{t.label} <span className="ml-0.5 text-xs text-muted-foreground tabular-nums">{counts[t.id]}</span></> }))} />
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
          salesId: false,
          closedAt: false,
          endDate: false,
          nationality: false,
          status: false,
          opsStatus: false,
          otherNotes: false,
          price: false,
          airfare: false,
          cost: false,
          profit: false,
          margin: false,
          paid: false,
          opsOwnerId: false,
          commissionMonth: false,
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
