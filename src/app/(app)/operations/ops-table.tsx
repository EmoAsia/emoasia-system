"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable, type QuickFilter, type RowGroup, type SummaryCtl } from "@/components/data-table";
import { ListTabs, useListTab } from "@/components/list-tabs";
import { chipCls, Meter, Pill, Seg, type PillTone } from "@/components/lean";
import { InfoTip } from "@/components/info-tip";
import { diffDays, fmtDate } from "@/lib/domain/dates";
import { TIME_GROUP_LABEL, TIME_GROUPS, timeGroup } from "@/lib/domain/booking-list";
import { OPS_STATUS_LABEL } from "@/lib/domain/labels";
import { OPS_STATUSES, type OpsStatus } from "@/lib/domain/types";
import { money, moneyShort } from "@/lib/format";
import { cn } from "@/lib/utils";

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

// "Sắp chạy" / "Đang chạy" không còn tab riêng — thành nhóm dòng (Nhóm theo: Thời gian)
const TABS = [
  { id: "active", label: "Sắp chạy & đang chạy" },
  { id: "ENDED", label: "Đã kết thúc" },
  { id: "all", label: "Tất cả" },
] as const;
type TabId = (typeof TABS)[number]["id"];
const inTab = (r: OpsRow, t: TabId) => t === "all" || (t === "active" ? r.phase !== "ENDED" : r.phase === t);

const lateCutoff = (r: OpsRow) => r.phase !== "ENDED" && !!r.cutOffDate && r.cutOffDate < r.today && r.pending > 0;
function quickFilters(meId: string): QuickFilter<OpsRow>[] {
  return [
    { key: "noowner", label: "Chưa phân công", test: (r) => r.ownerId === "none" && r.phase !== "ENDED" },
    { key: "pending", label: "Dịch vụ chưa xác nhận", test: (r) => r.pending > 0 },
    { key: "cutoff", label: "Quá cut-off", test: lateCutoff },
    { key: "roster", label: "Thiếu danh sách đoàn", test: (r) => r.travellers < r.pax && r.phase !== "ENDED" },
    { key: "soon", label: "Khởi hành 7 ngày tới", test: (r) => r.phase === "UPCOMING" && r.daysToStart <= 7 },
    { key: "unclosed", label: "Đã về, chưa hoàn tất", test: (r) => r.phase === "ENDED" && r.opsStatus !== "COMPLETED" },
    { key: "due", label: "Còn trả NCC", test: (r) => r.supplierDue > 0 },
    { key: "mine", label: "Của tôi", test: (r) => r.ownerId === meId },
  ];
}

/** Hàng "Cần xử lý": chip có số, bấm để lọc */
function TodoChips({ rows, ctl, meId, tab }: { rows: OpsRow[]; ctl: SummaryCtl; meId: string; tab: TabId }) {
  const q = Object.fromEntries(quickFilters(meId).map((f) => [f.key, rows.filter(f.test)]));
  const pending = q.pending.reduce((t, r) => t + r.pending, 0);
  const due = q.due.reduce((t, r) => t + r.supplierDue, 0);
  const chip = (key: string, label: string, tone: "warn" | "bad" | undefined, hint?: string, value?: number) => {
    const n = value ?? q[key].length;
    const on = ctl.quick === key;
    return (
      <button key={key} type="button" aria-pressed={on} onClick={() => ctl.toggleQuick(key)} className={chipCls(on)}>
        {label}
        <b className={cn(!on && n > 0 && tone === "warn" && "text-amber-600", !on && n > 0 && tone === "bad" && "text-rose-600")}>{n}</b>
        {hint && n > 0 && <span className={cn("text-xs font-normal", on ? "opacity-75" : "text-muted-foreground")}>{hint}</span>}
      </button>
    );
  };
  return (
    <div role="group" aria-label="Cần xử lý" className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-xs font-medium text-muted-foreground">Cần xử lý</span>
      {tab !== "ENDED" && (
        <>
          {chip("noowner", "Chưa phân công", "warn")}
          {chip("pending", "Dịch vụ chưa xác nhận", "bad", `${q.pending.length} tour`, pending)}
          {chip("cutoff", "Quá cut-off", "bad")}
          {chip("roster", "Thiếu danh sách đoàn", "warn")}
          {chip("soon", "Khởi hành 7 ngày tới", undefined)}
        </>
      )}
      {tab !== "active" && chip("unclosed", "Đã về, chưa hoàn tất", "warn")}
      {chip("due", "Còn trả NCC", undefined, moneyShort(due))}
      {chip("mine", "Của tôi", undefined)}
    </div>
  );
}

/** Trạng thái điều hành gộp thành 1 nhãn */
function opsPill(r: OpsRow): { label: string; tone: PillTone } {
  if (r.opsStatus === "COMPLETED") return { label: "Hoàn tất", tone: "green" };
  if (r.opsStatus === "NOT_SENT") return { label: OPS_STATUS_LABEL.NOT_SENT, tone: "gray" };
  if (r.pending > 0) return { label: `${r.pending} DV chưa xác nhận`, tone: lateCutoff(r) ? "red" : "amber" };
  if (r.phase === "ENDED") return { label: "Đã về, chưa hoàn tất", tone: "amber" };
  return { label: "Đã xác nhận đủ", tone: "green" };
}

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** "15 → 19/12" + còn N ngày / đang chạy · ngày k/n */
function TripDates({ r }: { r: OpsRow }) {
  const sameMonth = r.startDate.slice(0, 7) === r.endDate.slice(0, 7);
  const year = r.endDate.slice(0, 4) !== r.today.slice(0, 4) ? `/${r.endDate.slice(2, 4)}` : "";
  const len = diffDays(r.startDate, r.endDate) + 1;
  const sub = r.phase === "UPCOMING" ? `còn ${r.daysToStart} ngày` : r.phase === "RUNNING" ? `đang chạy · ngày ${diffDays(r.startDate, r.today) + 1}/${len}` : null;
  return (
    <div className="whitespace-nowrap tabular-nums" title={`${fmtDate(r.startDate)} → ${fmtDate(r.endDate)}`}>
      {sameMonth ? r.startDate.slice(8, 10) : ddmm(r.startDate)} → {ddmm(r.endDate)}{year}
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** Cut-off: "quá N ngày" (đỏ, còn DV chưa XN) / "dd/mm · còn N ngày" (cam, ≤ 7 ngày) / dd/mm */
function CutOffCell({ r }: { r: OpsRow }) {
  if (!r.cutOffDate) return <span className="text-muted-foreground">—</span>;
  const left = diffDays(r.today, r.cutOffDate);
  if (r.phase === "ENDED" || r.opsStatus === "COMPLETED") return <span className="text-muted-foreground tabular-nums">{ddmm(r.cutOffDate)}</span>;
  if (left < 0) return <span className={cn("whitespace-nowrap", r.pending > 0 ? "font-medium text-rose-600" : "text-muted-foreground")} title={fmtDate(r.cutOffDate)}>{r.pending > 0 ? `quá ${-left} ngày` : ddmm(r.cutOffDate)}</span>;
  return (
    <span className={cn("whitespace-nowrap tabular-nums", left <= 7 && "font-medium text-amber-700")} title={fmtDate(r.cutOffDate)}>
      {ddmm(r.cutOffDate)}{left <= 7 && ` · ${left === 0 ? "hôm nay" : `còn ${left} ngày`}`}
    </span>
  );
}

const initials = (name: string) => name.replace(/\(.*\)/, "").trim().split(/\s+/).filter(Boolean).slice(-2).map((w) => w[0]).join("").toUpperCase();
function Av({ name, label, tone }: { name: string; label: string; tone: "sales" | "ops" | "none" }) {
  return (
    <span title={`${label}: ${name || "Chưa phân công"}`} aria-label={`${label}: ${name || "Chưa phân công"}`}
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
        tone === "sales" && "bg-sky-50 text-sky-800",
        tone === "ops" && "bg-emerald-50 text-emerald-800",
        tone === "none" && "border border-dashed border-amber-400 bg-amber-50 text-amber-700",
      )}>
      {name ? initials(name) : "?"}
    </span>
  );
}

type GroupKey = "time" | "owner" | "none";
const GROUP_KEYS: GroupKey[] = ["time", "owner", "none"];

export function OpsTable({ rows, owners, today, meId }: { rows: OpsRow[]; owners: { value: string; label: string }[]; today: string; meId: string }) {
  const [tab, setTab] = useListTab<TabId>("dt:operations:tab", TABS.map((t) => t.id), "active");
  const [group, setGroup] = useState<GroupKey>("time");
  useEffect(() => {
    try {
      const v = window.localStorage.getItem("operations:group") as GroupKey | null;
      if (v && GROUP_KEYS.includes(v)) setGroup(v);
    } catch {
      /* bỏ qua */
    }
  }, []);
  const pickGroup = (g: GroupKey) => {
    setGroup(g);
    try {
      window.localStorage.setItem("operations:group", g);
    } catch {
      /* bỏ qua */
    }
  };
  const groupBy = useCallback(
    (r: OpsRow): RowGroup | null => {
      if (group === "owner") return { key: r.ownerId, label: r.ownerName || "Chưa phân công", rank: r.ownerId === "none" ? -1 : 0, tone: r.ownerId === "none" ? "amber" : undefined };
      if (group !== "time") return null;
      const g = timeGroup({ status: "RECEIVED", startDate: r.startDate, endDate: r.endDate }, today);
      return { key: g, label: g === "ONGOING" ? "Đang chạy" : TIME_GROUP_LABEL[g], rank: TIME_GROUPS.indexOf(g), tone: g === "ONGOING" ? "violet" : undefined };
    },
    [group, today],
  );
  const counts = Object.fromEntries(TABS.map((t) => [t.id, rows.filter((r) => inTab(r, t.id)).length])) as Record<TabId, number>;
  const data = rows.filter((r) => inTab(r, tab));
  const columns: ColumnDef<OpsRow, unknown>[] = [
    {
      accessorKey: "customerName",
      header: "Khách",
      enableHiding: false,
      meta: { label: "Khách / code" },
      cell: ({ row }) => (
        <div className="max-w-72 min-w-48">
          <Link href={`/bookings/${row.original.id}/ops`} className="block truncate font-medium hover:underline">{row.original.customerName}</Link>
          <div className="truncate font-mono text-xs text-muted-foreground">{row.original.bookingNo} · {row.original.code}</div>
        </div>
      ),
    },
    { accessorKey: "startDate", header: "Ngày", meta: { label: "Ngày đến → đi" }, cell: ({ row }) => <TripDates r={row.original} /> },
    {
      accessorKey: "pax",
      header: "Đoàn",
      meta: { label: "Đoàn (danh sách khách)", align: "right", total: (r) => r.reduce((t, x) => t + x.pax, 0) },
      cell: ({ row }) => (
        <div className="whitespace-nowrap">
          {row.original.pax}
          <div className={cn("text-xs", row.original.travellers < row.original.pax ? "text-amber-700" : "text-muted-foreground")}>DS {row.original.travellers}/{row.original.pax}</div>
        </div>
      ),
    },
    {
      accessorKey: "pending",
      header: "Trạng thái điều hành",
      meta: { label: "Trạng thái điều hành" },
      cell: ({ row }) => {
        const p = opsPill(row.original);
        return <Pill tone={p.tone}>{p.label}</Pill>;
      },
    },
    {
      accessorKey: "cost",
      header: "Chi phí NCC",
      meta: { label: "Chi phí NCC · còn trả", total: (r) => <>{money(r.reduce((t, x) => t + x.cost, 0))}<div className="text-xs font-normal text-muted-foreground">còn trả {money(r.reduce((t, x) => t + x.supplierDue, 0))}</div></> },
      cell: ({ row }) => {
        const r = row.original;
        return (
          <div className="w-32" title={`Chi phí ${money(r.cost)} · còn trả ${money(r.supplierDue)}`}>
            <b className="font-semibold tabular-nums">{moneyShort(r.cost)}</b>
            {r.cost > 0 && <Meter parts={[{ value: r.cost - r.supplierDue, className: "bg-emerald-600" }, { value: r.supplierDue, className: "bg-transparent" }]} />}
            <div className="mt-0.5 text-xs text-muted-foreground">{r.supplierDue > 0 ? `còn trả ${moneyShort(r.supplierDue)}` : r.cost > 0 ? "đã trả đủ" : ""}</div>
          </div>
        );
      },
    },
    {
      accessorKey: "cutOffDate",
      header: "Cut-off",
      meta: { label: "Cut-off" },
      sortingFn: (a, b) => (a.original.cutOffDate || "9999").localeCompare(b.original.cutOffDate || "9999"),
      cell: ({ row }) => <CutOffCell r={row.original} />,
    },
    {
      id: "people",
      accessorFn: (r) => r.ownerName,
      header: "Sales · ĐH",
      meta: { label: "Sales · điều hành" },
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Av name={row.original.salesName} label="Sales" tone="sales" />
          <Av name={row.original.ownerName} label="Điều hành" tone={row.original.ownerName ? "ops" : "none"} />
        </div>
      ),
    },
    // Ẩn mặc định — cho bộ lọc / Cột
    { accessorKey: "opsStatus", header: "Điều hành", meta: { label: "Trạng thái (gốc)" }, cell: ({ row }) => OPS_STATUS_LABEL[row.original.opsStatus] },
    { accessorKey: "ownerId", header: "Phụ trách", meta: { label: "Điều hành phụ trách" }, cell: ({ row }) => row.original.ownerName || <span className="text-amber-600">Chưa phân công</span> },
    { accessorKey: "supplierDue", header: "Còn trả NCC", meta: { label: "Còn trả NCC", align: "right", total: (r) => money(r.reduce((t, x) => t + x.supplierDue, 0)) }, cell: ({ getValue }) => money(getValue() as number) },
    { accessorKey: "bkk", header: "BKK", meta: { label: "BKK" } },
  ];
  return (
    <div className="space-y-3">
      <ListTabs label="Nhóm tour" tabs={TABS} value={tab} onChange={setTab} counts={counts} />
      <DataTable
        storageKey="operations:v2"
        columns={columns}
        data={data}
        summaryTop
        stickyScrollbar
        pagerTop
        groupBy={group === "none" ? undefined : groupBy}
        pagerStart={
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>Nhóm theo</span>
            <Seg
              label="Nhóm theo"
              value={group}
              onChange={pickGroup}
              options={[
                { id: "time", label: "Thời gian" },
                { id: "owner", label: "Phụ trách" },
                { id: "none", label: "Không" },
              ]}
            />
            <InfoTip>Thời gian: Đang chạy → 7 ngày tới → 30 ngày tới → Sau đó → Đã kết thúc. Trong nhóm vẫn theo cột đang sắp xếp.</InfoTip>
          </span>
        }
        summary={(r, ctl) => <TodoChips rows={r} ctl={ctl} meId={meId} tab={tab} />}
        quickFilters={quickFilters(meId)}
        period={{ today, fields: [{ key: "startDate", label: "Ngày đến", date: (r) => r.startDate, dir: "future" }] }}
        showTotals
        rowHref={(r) => `/bookings/${r.id}/ops`}
        searchText={(r) => `${r.bookingNo} ${r.code} ${r.customerName} ${r.salesName} ${r.ownerName}`}
        searchPlaceholder="Tìm số booking, code, tên khách…"
        initialSorting={[{ id: "startDate", desc: false }]}
        initialHidden={{ opsStatus: false, ownerId: false, supplierDue: false, bkk: false }}
        facets={[
          { columnId: "opsStatus", label: "Trạng thái", options: OPS_STATUSES.map((s) => ({ value: s, label: OPS_STATUS_LABEL[s] })) },
          { columnId: "ownerId", label: "Phụ trách", options: [{ value: "none", label: "Chưa phân công" }, ...owners] },
        ]}
      />
    </div>
  );
}
