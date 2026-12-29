"use client";

import { channelFilterOptions, channelFilterValues, channelTag, type Channel, type Partner } from "@/lib/domain/channel";
import { ChannelTag } from "@/components/channel-tag";
import { nationalityOptions } from "@/lib/domain/countries";
import { Cake } from "lucide-react";
import { birthdayText, type TripBirthday } from "@/lib/domain/birthday";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import { BulkAssign } from "@/components/bulk-assign";
import { setOpsOwner } from "@/app/actions/ops";
import { DataTable, type QuickFilter, type RowGroup, type TodoItem } from "@/components/data-table";
import { Meter, Pill, Seg, type PillTone } from "@/components/lean";
import { ListTabs, OtherTabHits, useListTab } from "@/components/list-tabs";
import { InfoTip } from "@/components/info-tip";
import { bookingColumn, marginToCheck, opsGroup, TIME_GROUP_LABEL, TIME_GROUPS, timeGroup, type PayPart } from "@/lib/domain/booking-list";
import { OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import type { CommissionState } from "@/lib/domain/commission";
import { diffDays, fmtDate, fmtMonth } from "@/lib/domain/dates";
import type { MarginFlag } from "@/lib/domain/finance";
import { DEPOSIT_STATES, DEPOSIT_STATE_LABEL, holdLate, isHolding, isSale, saleLabel, type DepositState } from "@/lib/domain/booking-state";
import { BOOKING_STATUS_LABEL, OPS_STATUS_LABEL } from "@/lib/domain/labels";
import { OPS_STATUSES, type BookingCurrency, type BookingStatus, type OpsStatus } from "@/lib/domain/types";
import { money, moneyShort, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface BookingRow {
  id: string;
  /** Link trang chuyến đi (request gốc) hoặc trang booking */
  href: string;
  bookingNo: string;
  code: string;
  customerName: string;
  /** Tìm thêm theo: số invoice, SĐT, email khách */
  find: string;
  channel: Channel;
  partnerId: string;
  /** Tên đại lý */
  partner: string;
  salesId: string;
  salesName: string;
  supportSalesId: string;
  supportName: string;
  /** "" khi đang giữ chỗ (chưa chốt) */
  closedAt: string;
  /** Hạn giữ chỗ, "" = booking đã chốt */
  holdUntil: string;
  startDate: string;
  endDate: string;
  pax: number;
  nationality: string;
  status: BookingStatus;
  /** Suy ra từ tiền khách (không sửa tay) */
  depositState: DepositState;
  opsStatus: OpsStatus;
  /** Giá bán quy VND */
  price: number;
  /** Tiền tệ giá bán của booking + tỷ giá (VND: 1) + giá bán theo tiền tệ gốc */
  currency: BookingCurrency;
  fxRate: number;
  priceOrig: number;
  landTourVN: number;
  landTourIntl: number;
  airfare: number;
  /** "none" khi chưa giao người điều hành */
  opsOwnerId: string;
  opsOwnerName: string;
  /** Hạn chốt dịch vụ (cut-off), "" nếu chưa có */
  cutOffDate: string;
  /** Ghi chú nội bộ của booking (dòng phụ ở cột Lưu ý) */
  note: string;
  /** Lưu ý khác của đoàn: có trên phiếu guide và tin gửi NCC */
  otherNotes: string;
  /** Khách có sinh nhật rơi vào ngày tour */
  birthdays: TripBirthday[];
  cost: number;
  profit: number | null;
  margin: number | null;
  marginFlag: MarginFlag;
  paid: number;
  receivable: number;
  /** Sales báo khách đã trả, chờ Kế toán xác nhận */
  awaiting: number;
  /** Phải trả lại khách: booking huỷ còn giữ quá phí huỷ, hoặc khách trả thừa */
  refundDue: number;
  /** Tiền của các đợt thanh toán đã quá hạn mà chưa thu */
  overdue: number;
  /** Hạn của đợt quá hạn sớm nhất, "" nếu không có */
  overdueSince: string;
  /** Số dịch vụ trên phiếu điều tour (không tính huỷ) / còn chờ xác nhận */
  servicesTotal: number;
  servicesPending: number;
  commissionMonth: string;
  commissionState: CommissionState;
  /** Tiền khách đã thu theo loại (Cọc / Thanh toán còn lại) */
  deposit: PayPart;
  /** Hạn đợt cọc theo invoice ("" nếu chưa có invoice) */
  depositDue: string;
  balance: PayPart;
  /** Hoa hồng người đang xem được thấy (sales: phần của mình); null nếu không được xem / chưa có chi phí */
  commission: number | null;
}

/** Dòng Tổng không cộng booking huỷ (giá bán đó không còn thu) và booking giữ chỗ (chưa bán), trừ khi chỉ đang xem các booking đó */
const counted = (rows: BookingRow[]) => (rows.some(isSale) ? rows.filter(isSale) : rows.some(live) ? rows.filter(live) : rows);
const total = (rows: BookingRow[], k: keyof BookingRow) => counted(rows).reduce((t, r) => t + (Number(r[k]) || 0), 0);
const sum = (k: keyof BookingRow) => (rows: BookingRow[]) => money(total(rows, k));

/** Lọc theo tháng (YYYY-MM) của một cột ngày */
const monthFilter: FilterFn<BookingRow> = (row, columnId, value) => {
  if (value === undefined || value === "__all") return true;
  return String(row.getValue(columnId) ?? "").startsWith(String(value));
};

// "Sắp đi" / "Đang đi" không còn tab riêng — thành nhóm dòng (Nhóm theo: Thời gian)
const TABS = [
  { id: "active", label: "Sắp đi & đang đi" },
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
    case "active":
      return !cancelled && r.endDate >= today;
    case "finished":
      return !cancelled && r.endDate < today;
  }
}

const live = (r: BookingRow) => r.status !== "CANCELLED";
function quickFilters(today: string, meId: string): QuickFilter<BookingRow>[] {
  return [
    { key: "hold", label: "Giữ chỗ", test: isHolding },
    { key: "deposit", label: "Chưa cọc", test: (r) => isSale(r) && r.depositState === "NONE" && r.opsStatus !== "COMPLETED" },
    { key: "overdue", label: "Quá hạn thu", test: (r) => live(r) && r.overdue > 0 },
    { key: "cutoff", label: "Quá cut-off", test: (r) => live(r) && !!r.cutOffDate && r.cutOffDate < today && r.opsStatus !== "COMPLETED" },
    { key: "noops", label: "Chưa giao điều hành", test: (r) => opsGroup.unassigned(r, today) },
    { key: "birthday", label: "Có sinh nhật", test: (r) => r.birthdays.some((x) => x.date >= today) },
    { key: "mine", label: "Của tôi", test: (r) => r.salesId === meId || r.opsOwnerId === meId },
    // Link từ Dashboard / Tổng quan (?quick=receivable) — không có chip riêng
    { key: "receivable", label: "Còn phải thu", test: (r) => isSale(r) && r.receivable > 0 },
    { key: "live", label: "Đã chốt, không tính huỷ", test: isSale },
    { key: "soon", label: "Đến trong 7 ngày", test: (r) => opsGroup.soon(r, today) },
    { key: "running", label: "Đang đi", test: (r) => opsGroup.running(r, today) },
    { key: "cutoffsvc", label: "Quá cut-off, còn DV chưa xác nhận", test: (r) => opsGroup.cutoffLate(r, r.servicesPending, today) },
    { key: "unclosed", label: "Đã về, chưa hoàn tất", test: (r) => opsGroup.unclosed(r, today) },
    { key: "margin", label: "Cần kiểm tra margin", test: (r) => marginToCheck(r, r.marginFlag, today) },
    { key: "notsent", label: "Chưa gửi điều hành", test: (r) => opsGroup.notSent(r, today) },
    { key: "notsent14", label: "Chờ sales gửi, đến trong 14 ngày", test: (r) => opsGroup.notSentSoon(r, today) },
  ];
}

/** Việc "Cần xử lý" (nút xổ bên phải dòng lọc): số theo từng lọc nhanh */
function todoItems({ rows, today, showFinance, meId, cancelled }: { rows: BookingRow[]; today: string; showFinance: boolean; meId: string; cancelled: boolean }): TodoItem[] {
  const q = Object.fromEntries(quickFilters(today, meId).map((f) => [f.key, rows.filter(f.test)]));
  const nextDeposit = q.deposit.map((r) => r.startDate).filter((d) => d >= today).sort()[0];
  const cutoffPending = total(q.cutoff, "servicesPending");
  const out: TodoItem[] = [];
  const chip = (key: string, label: string, tone: "warn" | "bad" | undefined, hint?: string) => {
    out.push({ key, label, count: q[key].length, tone, hint });
  };
  if (!cancelled) {
    const late = q.hold.filter((r) => holdLate(r.holdUntil, today)).length;
    chip("hold", "Giữ chỗ", late ? "bad" : "warn", late ? `${late} quá hạn` : undefined);
    chip("deposit", "Chưa cọc", "warn", nextDeposit ? `gần nhất đến ${ddmm(nextDeposit)}` : undefined);
    if (showFinance) chip("overdue", "Quá hạn thu", "bad", moneyShort(total(q.overdue, "overdue")));
    chip("cutoff", "Quá cut-off", "bad", cutoffPending ? `${cutoffPending} DV chưa xác nhận` : undefined);
    chip("noops", "Chưa giao điều hành", "warn");
    const born = q.birthday.flatMap((r) => r.birthdays).map((x) => x.date).filter((d) => d >= today).sort()[0];
    chip("birthday", "Có sinh nhật", undefined, born ? `gần nhất ${ddmm(born)}` : undefined);
  }
  chip("mine", "Của tôi", undefined);
  return out;
}

/** Giai đoạn: gộp trạng thái booking + điều hành + ngày đi thành 1 nhãn */
function stage(r: BookingRow, today: string): { label: string; tone: PillTone; rank: number } {
  const col = bookingColumn(r, today);
  if (!col) return { label: "Đã huỷ", tone: "gray", rank: 9 };
  if (col === "HOLD") return { label: saleLabel(r, r.depositState, today), tone: holdLate(r.holdUntil, today) && r.depositState !== "WAITING" ? "red" : "amber", rank: 1 };
  if (col === "COMPLETED") return { label: "Hoàn tất", tone: "green", rank: 8 };
  if (col === "ENDED") return { label: "Chưa hoàn tất", tone: "amber", rank: 7 };
  if (col === "TRAVELING") return { label: "Đang đi", tone: "violet", rank: 6 };
  const late = !!r.cutOffDate && r.cutOffDate < today;
  if (r.opsStatus === "IN_PROGRESS" && r.servicesPending > 0 && late) return { label: `${r.servicesPending} DV chưa xác nhận`, tone: "red", rank: 0 };
  if (col === "UNPAID") return { label: DEPOSIT_STATE_LABEL[r.depositState], tone: "amber", rank: 1 };
  if (col === "NOT_SENT") return { label: OPS_STATUS_LABEL.NOT_SENT, tone: "gray", rank: 2 };
  if (r.servicesTotal > 0) {
    const ok = r.servicesTotal - r.servicesPending;
    return { label: `Đang điều · ${ok}/${r.servicesTotal}`, tone: ok >= r.servicesTotal ? "blue" : "amber", rank: ok >= r.servicesTotal ? 4 : 3 };
  }
  return { label: OPS_STATUS_LABEL[r.opsStatus], tone: "amber", rank: 3 };
}

function StagePill({ r, today }: { r: BookingRow; today: string }) {
  const st = stage(r, today);
  return <Pill tone={st.tone}>{st.label}</Pill>;
}

const searchText = (r: BookingRow) => `${r.bookingNo} ${r.code} ${r.customerName} ${r.partner} ${r.find} ${r.salesName} ${r.nationality} ${r.otherNotes} ${r.note} ${r.birthdays.map((x) => x.name).join(" ")}`;
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Cut-off: "quá N ngày" (đỏ) / "dd/mm · còn N ngày" (cam, ≤ 7 ngày) / dd/mm */
function CutOffCell({ r, today }: { r: BookingRow; today: string }) {
  if (!r.cutOffDate) return <span className="text-muted-foreground">—</span>;
  const done = r.opsStatus === "COMPLETED" || r.status === "CANCELLED";
  const left = diffDays(today, r.cutOffDate);
  if (done) return <span className="text-muted-foreground tabular-nums" title={fmtDate(r.cutOffDate)}>{ddmm(r.cutOffDate)}</span>;
  if (left < 0) return <span className="font-medium whitespace-nowrap text-rose-700" title={`Cut-off ${fmtDate(r.cutOffDate)}`}>quá {-left} ngày</span>;
  return (
    <span className={cn("inline-block max-w-24 whitespace-normal tabular-nums", left <= 7 && "font-medium text-amber-700")} title={fmtDate(r.cutOffDate)}>
      {ddmm(r.cutOffDate)}{left <= 7 && <> · <span className="whitespace-nowrap">{left === 0 ? "hôm nay" : `còn ${left} ngày`}</span></>}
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

const payWhen = (p: PayPart) =>
  [p.first ? (p.first === p.last ? ddmm(p.first) : `${ddmm(p.first)} – ${ddmm(p.last)}`) : "", p.methods.join(", ")].filter(Boolean).join(" · ");

/** Đặt cọc: số đã cọc · ngày · hình thức; chưa cọc → hạn cọc (đỏ khi quá) */
function DepositCell({ r, today }: { r: BookingRow; today: string }) {
  const p = r.deposit;
  if (p.amount) {
    return (
      <div className="text-right whitespace-nowrap">
        <span className="tabular-nums">{money(p.amount)}</span>
        {payWhen(p) && <div className="ml-auto max-w-28 text-xs whitespace-normal text-muted-foreground">{payWhen(p)}</div>}
      </div>
    );
  }
  if (r.status === "CANCELLED" || r.depositState === "PAID") return <div className="text-right text-muted-foreground">—</div>;
  if (r.depositState === "WAITING") return <div className="text-right text-xs whitespace-nowrap text-amber-700">{r.awaiting > 0 && <div className="text-sm tabular-nums">{money(r.awaiting)}</div>}chờ xác nhận</div>;
  // Đang giữ chỗ: hạn đã ở nhãn tình trạng
  if (r.holdUntil) return <div className="text-right text-muted-foreground">—</div>;
  const late = !!r.depositDue && r.depositDue < today;
  return (
    <div className="text-right whitespace-nowrap">
      <span className="text-muted-foreground">—</span>
      <div className={cn("ml-auto max-w-28 text-xs whitespace-normal", late ? "text-rose-700" : "text-amber-700")}>
        chưa cọc{r.depositDue && (late ? ` · quá hạn ${diffDays(r.depositDue, today)} ngày` : ` · hạn ${ddmm(r.depositDue)}`)}
      </div>
    </div>
  );
}

/** Thanh toán còn lại: còn phải thu (đỏ khi có đợt quá hạn) + thanh đã thu cả booking + khoản còn lại đã thu · ngày · hình thức */
function BalanceCell({ r, today }: { r: BookingRow; today: string }) {
  if (r.status === "CANCELLED") return r.refundDue > 0 ? <span className="font-medium whitespace-nowrap text-rose-700">phải hoàn {money(r.refundDue)}</span> : <span className="text-muted-foreground">—</span>;
  const late = r.overdue > 0;
  const p = r.balance;
  return (
    <div className="w-36 min-[90rem]:w-40" title={`Đã thu ${money(r.paid)} / ${money(r.price)}`}>
      {r.receivable > 0 ? <b className={cn("font-semibold tabular-nums", late && "text-rose-700")}>còn {money(r.receivable)}</b> : r.refundDue > 0 ? <span className="text-amber-700">trả thừa {money(r.refundDue)}</span> : <span className="text-muted-foreground">đã thu đủ</span>}
      {r.price > 0 && <Meter parts={[{ value: r.paid, className: "bg-emerald-600" }, { value: r.overdue, className: "bg-rose-500" }, { value: Math.max(0, r.receivable - r.overdue), className: "bg-transparent" }]} />}
      <div className="mt-0.5 text-xs whitespace-nowrap text-muted-foreground">
        {p.amount ? <>đã thu {moneyShort(p.amount)}{payWhen(p) && ` · ${payWhen(p)}`}</> : <>đã thu {r.price ? pct((r.paid / r.price) * 100) : moneyShort(r.paid)}</>}
      </div>
      {r.awaiting > 0 && r.depositState === "PAID" && <div className="text-xs whitespace-nowrap text-amber-700">chờ xác nhận {money(r.awaiting)}</div>}
      {late && r.overdueSince && <div className="text-xs text-rose-700">quá hạn {diffDays(r.overdueSince, today)} ngày</div>}
    </div>
  );
}

/** Thẻ booking trên điện thoại: ai · khi nào · đang ở đâu · còn thiếu gì */
/** Sinh nhật khách trong ngày tour; đã chuẩn bị xong thì nhạt đi */
function BirthdayTags({ items }: { items: TripBirthday[] }) {
  return items.map((x) => (
    <div key={`${x.travellerId}-${x.date}`} className={cn("flex items-start gap-1", x.done ? "text-muted-foreground" : "text-rose-700 dark:text-rose-300")}>
      <Cake className="mt-0.5 size-3 shrink-0" aria-label="Sinh nhật" /> <span className="min-w-0">{birthdayText(x)}</span>
    </div>
  ));
}

function BookingCard({ r, today, showFinance }: { r: BookingRow; today: string; showFinance: boolean }) {
  const st = stage(r, today);
  const until = diffDays(today, r.startDate);
  const open = r.status !== "CANCELLED" && r.opsStatus !== "COMPLETED";
  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={r.href} className="block truncate font-medium hover:underline">{r.customerName}</Link>
          <div className="truncate font-mono text-xs text-muted-foreground">{r.bookingNo} · {r.code}</div>
          <ChannelTag channel={r.channel} partner={r.partner} />
        </div>
        <span className="shrink-0"><Pill tone={st.tone}>{st.label}</Pill></span>
      </div>
      <div className="flex justify-between gap-3 tabular-nums">
        <span>{ddmm(r.startDate)} → {fmtDate(r.endDate)} · {r.pax} khách</span>
        {r.status !== "CANCELLED" && until > 0 && <span className="shrink-0 text-muted-foreground">còn {until} ngày</span>}
      </div>
      {r.birthdays.length > 0 && <div className="text-xs"><BirthdayTags items={r.birthdays} /></div>}
      {!showFinance && <div className="text-muted-foreground tabular-nums">Giá bán {money(r.price)}</div>}
      {r.refundDue > 0 && <div className="font-medium text-rose-700 tabular-nums">{r.status === "CANCELLED" ? "Phải hoàn khách" : "Khách trả thừa"} {money(r.refundDue)}</div>}
      {r.awaiting > 0 && r.status !== "CANCELLED" && <div className="text-amber-700 tabular-nums">Chờ xác nhận {money(r.awaiting)}</div>}
      {showFinance && r.status !== "CANCELLED" && (
        <div className="flex justify-between gap-3 tabular-nums">
          <span className={cn(r.overdue > 0 ? "font-medium text-rose-700" : r.receivable <= 0 && "text-muted-foreground")}>
            {r.receivable > 0 ? `Còn thu ${money(r.receivable)}` : "Đã thu đủ"}{r.overdue > 0 && r.overdueSince && ` · quá hạn ${diffDays(r.overdueSince, today)} ngày`}
          </span>
          <span className="shrink-0 text-muted-foreground">{moneyShort(r.price)}</span>
        </div>
      )}
      <div className="flex justify-between gap-3 border-t pt-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">{r.salesName || "Chưa có sales"} · {r.opsOwnerName ? `ĐH ${r.opsOwnerName}` : <span className={cn(open && r.endDate >= today && "text-amber-700")}>Chưa giao điều hành</span>}</span>
        {open && r.cutOffDate && <span className="shrink-0">Cut-off <CutOffCell r={r} today={today} /></span>}
      </div>
    </div>
  );
}

/** Trạng thái booking = Giữ chỗ, tình trạng cọc, hoặc Đã huỷ */
type StatusKey = DepositState | "HOLD" | "CANCELLED";
const STATUS_KEYS: StatusKey[] = ["HOLD", ...DEPOSIT_STATES, "CANCELLED"];
const STATUS_LABEL: Record<StatusKey, string> = { ...DEPOSIT_STATE_LABEL, HOLD: "Giữ chỗ", CANCELLED: BOOKING_STATUS_LABEL.CANCELLED };
const STATUS_TONE: Record<StatusKey, PillTone> = { HOLD: "amber", NONE: "amber", WAITING: "amber", PAID: "blue", CANCELLED: "gray" };
const statusKey = (r: BookingRow): StatusKey => (r.status === "CANCELLED" ? "CANCELLED" : r.holdUntil ? "HOLD" : r.depositState);

type GroupKey = "time" | "sales" | "none";
const GROUP_KEYS: GroupKey[] = ["time", "sales", "none"];

export function BookingsTable({
  rows,
  partners,
  meId,
  salesOptions,
  months,
  closedMonths,
  opsOwnerOptions,
  today,
  showSales,
  showFinance,
  showCommission,
  assignOps,
}: {
  /** Giao điều hành hàng loạt (Ops Manager / Quản lý / Quản trị) — danh sách team Ops */
  assignOps?: { value: string; label: string }[];
  rows: BookingRow[];
  /** Đại lý, cho ô lọc Kênh bán */
  partners: Partner[];
  meId: string;
  salesOptions: { value: string; label: string }[];
  months: string[];
  closedMonths: string[];
  opsOwnerOptions: { value: string; label: string }[];
  today: string;
  showSales: boolean;
  showFinance: boolean;
  /** Có phần hoa hồng để xem: sales (của mình), người có quyền commission.view_all */
  showCommission: boolean;
}) {
  const [tab, pickTab] = useListTab<TabId>(TAB_KEY, TABS.map((t) => t.id), "active");
  const [group, setGroup] = useState<GroupKey>("time");
  useEffect(() => {
    try {
      const v = window.localStorage.getItem("bookings:group") as GroupKey | null;
      if (v && GROUP_KEYS.includes(v)) setGroup(v);
    } catch {
      /* bỏ qua */
    }
  }, []);
  const pickGroup = (g: GroupKey) => {
    setGroup(g);
    try {
      window.localStorage.setItem("bookings:group", g);
    } catch {
      /* bỏ qua */
    }
  };
  const groupBy = useCallback(
    (r: BookingRow): RowGroup | null => {
      if (group === "sales") return { key: r.salesId || "~", label: r.salesName || "Chưa có sales" };
      if (group !== "time") return null;
      const g = timeGroup(r, today);
      return { key: g, label: TIME_GROUP_LABEL[g], rank: TIME_GROUPS.indexOf(g), tone: g === "ONGOING" ? "violet" : undefined };
    },
    [group, today],
  );
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.id, rows.filter((r) => inTab(r, t.id, today)).length])) as Record<TabId, number>, [rows, today]);
  const data = useMemo(() => rows.filter((r) => inTab(r, tab, today)), [rows, tab, today]);

  const money$ = (k: keyof BookingRow, label: string, header = label): ColumnDef<BookingRow, unknown> => ({
    accessorKey: k,
    header,
    meta: { label, align: "right", total: sum(k) },
    cell: ({ getValue }) => (getValue() == null ? <span className="text-muted-foreground">—</span> : <span className="whitespace-nowrap">{money(getValue() as number)}</span>),
  });
  // Thứ tự hiện (12/2026, người dùng chốt): Khách · Sales · Ngày đến · Ngày về · Pax · Cut-off · Lưu ý · Cọc · Remaining balance ·
  // … — thứ tự cuối cùng xếp ở ORDER bên dưới; các cột khác ẩn, mở ở nút Cột
  const columns: ColumnDef<BookingRow, unknown>[] = [
    {
      accessorKey: "code",
      header: "Khách hàng",
      enableHiding: false,
      meta: { label: "Khách hàng · số booking" },
      cell: ({ row }) => (
        <div className="w-48 min-[90rem]:w-52">
          <Link href={row.original.href} className="block truncate font-medium hover:underline">
            {row.original.customerName}
          </Link>
          <div className="truncate font-mono text-xs text-muted-foreground" title={`${row.original.bookingNo} · ${row.original.code}`}>{row.original.bookingNo} · {row.original.code}</div>
          <div className="mt-1 flex text-xs"><StagePill r={row.original} today={today} /><ChannelTag channel={row.original.channel} partner={row.original.partner} className="ml-1.5" /></div>
        </div>
      ),
    },
    {
      accessorKey: "salesId",
      header: "Sales",
      meta: { label: "Sales" },
      sortingFn: (a, b) => a.original.salesName.localeCompare(b.original.salesName, "vi"),
      cell: ({ row }) => (
        <div className="max-w-22 whitespace-normal min-[90rem]:max-w-none min-[90rem]:whitespace-nowrap">
          {row.original.salesName}
          {row.original.supportName && <div className="text-xs text-muted-foreground">+ {row.original.supportName}</div>}
        </div>
      ),
    },
    {
      accessorKey: "startDate",
      header: "Ngày đến",
      meta: { label: "Ngày đến" },
      cell: ({ row }) => {
        const r = row.original;
        const until = diffDays(today, r.startDate);
        const len = diffDays(r.startDate, r.endDate) + 1;
        const sub = r.status === "CANCELLED" ? null : until > 0 ? `còn ${until} ngày` : r.endDate >= today ? `đang đi · ngày ${1 - until}/${len}` : null;
        return (
          <div className="whitespace-nowrap tabular-nums">
            {fmtDate(r.startDate)}
            {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
          </div>
        );
      },
    },
    { accessorKey: "endDate", header: "Ngày về", meta: { label: "Ngày về" }, cell: ({ row: { original: r } }) => <span className="whitespace-nowrap tabular-nums" title={fmtDate(r.endDate)}>{r.endDate.slice(0, 4) === r.startDate.slice(0, 4) ? ddmm(r.endDate) : fmtDate(r.endDate)}</span> },
    { accessorKey: "pax", header: "Pax", meta: { label: "Số khách", align: "right", total: (r) => total(r, "pax") } },
    {
      accessorKey: "cutOffDate",
      header: "Cut-off",
      meta: { label: "Cut-off (hạn chốt dịch vụ)" },
      sortingFn: (a, b) => (a.original.cutOffDate || "9999").localeCompare(b.original.cutOffDate || "9999"),
      cell: ({ row }) => <CutOffCell r={row.original} today={today} />,
    },
    {
      accessorKey: "otherNotes",
      header: "Lưu ý",
      meta: { label: "Lưu ý · ghi chú" },
      enableSorting: false,
      cell: ({ row: { original: { otherNotes, note, birthdays } } }) =>
        otherNotes || note || birthdays.length ? (
          <div className="w-28 text-xs whitespace-pre-line" title={[...birthdays.map((x) => `Sinh nhật ${birthdayText(x)}`), otherNotes, note].filter(Boolean).join("\n")}>
            <BirthdayTags items={birthdays} />
            {otherNotes && <div className="line-clamp-3">{otherNotes}</div>}
            {note && <div className={cn("text-muted-foreground", otherNotes ? "line-clamp-1" : "line-clamp-3")}>{note}</div>}
          </div>
        ) : <span className="text-muted-foreground">—</span>,
    },
    // ── Ẩn mặc định ──
    { accessorKey: "closedAt", header: "Ngày chốt", filterFn: monthFilter, meta: { label: "Ngày chốt" }, cell: ({ getValue }) => fmtDate(getValue() as string) || <span className="text-muted-foreground">—</span> },
    {
      accessorKey: "channel",
      header: "Kênh bán",
      meta: { label: "Kênh bán" },
      filterFn: (row, _id, v) => channelFilterValues(row.original.channel, row.original.partnerId).includes(v as string),
      cell: ({ row }) => channelTag(row.original.channel, row.original.partner) || "B2C",
    },
    { accessorKey: "nationality", header: "Quốc tịch", meta: { label: "Quốc tịch" } },
    {
      id: "stage",
      accessorFn: (r) => stage(r, today).rank,
      header: "Tình trạng",
      meta: { label: "Tình trạng" },
      cell: ({ row }) => <StagePill r={row.original} today={today} />,
    },
    { id: "status", accessorFn: statusKey, header: "Trạng thái booking", meta: { label: "Trạng thái booking" }, cell: ({ row }) => { const k = statusKey(row.original); return <Pill tone={STATUS_TONE[k]}>{STATUS_LABEL[k]}</Pill>; } },
    { accessorKey: "opsStatus", header: "Điều hành", meta: { label: "Điều hành (trạng thái)" }, cell: ({ row }) => <OpsStatusBadge s={row.original.opsStatus} /> },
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
      accessorKey: "opsOwnerId",
      header: "Người điều hành",
      meta: { label: "Người điều hành" },
      sortingFn: (a, b) => a.original.opsOwnerName.localeCompare(b.original.opsOwnerName, "vi"),
      cell: ({ row }) => <span className="whitespace-nowrap">{row.original.opsOwnerName || <span className="text-muted-foreground">Chưa giao</span>}</span>,
    },
  ];
  if (showFinance) {
    // Sau "Lưu ý": Đặt cọc · Thanh toán còn lại (gộp cả đã thu / còn phải thu)
    columns.splice(columns.findIndex((c) => (c as { accessorKey?: string }).accessorKey === "otherNotes") + 1, 0,
      {
        id: "deposit",
        accessorFn: (r) => r.deposit.amount,
        header: "Đặt cọc",
        meta: { label: "Đặt cọc", align: "right", total: (rs) => money(counted(rs).reduce((t, x) => t + x.deposit.amount, 0)) },
        cell: ({ row }) => <DepositCell r={row.original} today={today} />,
      },
      {
        id: "balance",
        accessorFn: (r) => r.receivable,
        header: "Thanh toán còn lại",
        meta: { label: "Thanh toán còn lại", total: (rs) => <>còn {money(total(rs, "receivable"))}<div className="text-xs font-normal text-muted-foreground">đã thu {money(total(rs, "paid"))}</div></> },
        cell: ({ row }) => <BalanceCell r={row.original} today={today} />,
      },
    );
  }
  // Giá bán + các phần của giá bán + chi phí: mọi người xem được danh sách, kể cả Ops (người dùng chốt 12/2026) — số tiền quy VND
  columns.push(
    {
      accessorKey: "price",
      header: "Giá bán",
      meta: { label: "Giá bán (VND)", align: "right", total: sum("price") },
      cell: ({ row }) => (
        <div className="text-right whitespace-nowrap">
          <span className="tabular-nums">{money(row.original.price)}</span>
          {row.original.currency === "USD" && <div className="text-xs text-muted-foreground">{money(row.original.priceOrig)} USD</div>}
        </div>
      ),
    },
    { accessorKey: "currency", header: "Tiền tệ", meta: { label: "Tiền tệ" }, cell: ({ getValue }) => <span className="font-medium">{getValue() as string}</span> },
    {
      accessorKey: "fxRate",
      header: "Tỷ giá",
      meta: { label: "Tỷ giá (VND / 1 USD)", align: "right" },
      cell: ({ row }) => (row.original.currency === "USD" ? <span className="tabular-nums">{money(row.original.fxRate)}</span> : <span className="text-muted-foreground">—</span>),
    },
    money$("landTourVN", "Land tour VN"), money$("airfare", "Vé máy bay"), money$("landTourIntl", "Tour nước ngoài"),
  );
  columns.push(money$("cost", "Chi phí"));
  if (showFinance) {
    columns.push(
      money$("profit", "Lợi nhuận"),
      // ── Ẩn mặc định ──
      {
        accessorKey: "margin",
        header: "Tỷ suất LN (%)",
        meta: {
          label: "Tỷ suất lợi nhuận (LN / giá bán)",
          align: "right",
          total: (r) => {
            const p = total(r, "price"), pr = total(r, "profit");
            return pct(p ? (pr / p) * 100 : null);
          },
        },
        cell: ({ row }) => (
          <span className={cn(row.original.marginFlag === "HIGH" && "font-medium text-amber-700", row.original.marginFlag === "LOW" && "font-medium text-rose-700")}>{pct(row.original.margin)}</span>
        ),
      },
      money$("paid", "Đã thu"),
    );
  }
  if (showCommission) {
    columns.push(
      money$("commission", "Hoa hồng"),
      {
        accessorKey: "commissionMonth",
        header: "Kỳ hoa hồng",
        meta: { label: "Kỳ hoa hồng (tháng trả)" },
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            {fmtMonth(row.original.commissionMonth)}
            {row.original.commissionState === "FINAL" ? <ToneBadge t="green">Chốt</ToneBadge> : row.original.commissionState === "ESTIMATED" ? <ToneBadge t="amber">Tạm</ToneBadge> : null}
          </div>
        ),
      },
    );
  }

  // Thứ tự cột hiện (người dùng chốt 12/2026); cột không có trong danh sách (đang ẩn) đứng sau
  const ORDER = [
    "code", "salesId", "startDate", "endDate", "pax", "cutOffDate", "otherNotes",
    "deposit", "balance",
    "currency", "fxRate", "landTourVN", "airfare", "landTourIntl", "price", "cost", "profit", "margin", "commission", "commissionMonth",
    "opsStatus", "stage",
  ];
  const colId = (c: ColumnDef<BookingRow, unknown>) => c.id ?? (c as { accessorKey?: string }).accessorKey ?? "";
  const rank = (c: ColumnDef<BookingRow, unknown>, i: number) => (ORDER.includes(colId(c)) ? ORDER.indexOf(colId(c)) : 1000 + i);
  const ordered = columns.map((c, i) => ({ c, r: rank(c, i) })).sort((a, b) => a.r - b.r).map((x) => x.c);

  return (
    <div className="space-y-3">
      <ListTabs label="Nhóm booking" tabs={TABS} value={tab} onChange={pickTab} counts={counts} />
      <DataTable
        storageKey="bookings:v7"
        columns={ordered}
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
                ...(showSales ? [{ id: "sales" as const, label: "Sales" }] : []),
                { id: "none", label: "Không" },
              ]}
            />
            <InfoTip>Thời gian: Đang đi → 7 ngày tới → 30 ngày tới → Sau đó → Đã kết thúc → Huỷ. Trong nhóm vẫn theo cột đang sắp xếp.</InfoTip>
          </span>
        }
        todo={(r) => todoItems({ rows: r, today, showFinance, meId, cancelled: tab === "cancelled" })}
        period={{
          today,
          fields: [
            { key: "startDate", label: "Ngày đến", date: (r) => r.startDate, dir: "future" },
            { key: "endDate", label: "Ngày về", date: (r) => r.endDate, dir: "future" },
            { key: "closedAt", label: "Ngày chốt", date: (r) => r.closedAt },
          ],
        }}
        quickFilters={quickFilters(today, meId)}
        showTotals
        rowHref={(r) => r.href}
        mobileCard={(r) => <BookingCard r={r} today={today} showFinance={showFinance} />}
        bulk={assignOps ? {
          rowId: (r) => r.id,
          canSelect: (r) => r.status !== "CANCELLED",
          bar: (ids, clear) => <BulkAssign ids={ids} label="Giao điều hành" options={assignOps} run={(id, who) => setOpsOwner(id, who)} consequence="Người được giao nhận thông báo cho từng booking." onDone={clear} />,
        } : undefined}
        searchText={searchText}
        searchNote={(q) => <OtherTabHits query={q} tabs={TABS.filter((t) => t.id !== tab && t.id !== "all" && tab !== "all")} onPick={pickTab} rows={rows} inTab={(r, t) => inTab(r, t, today)} text={searchText} />}
        searchPlaceholder="Tìm tên khách, số booking, invoice, SĐT…"
        initialSorting={[{ id: "startDate", desc: false }]}
        initialHidden={{
          closedAt: false,
          nationality: false,
          // Đã có nhãn ở ô Khách hàng
          channel: false,
          status: false,
          owners: false,
          opsOwnerId: false,
          paid: false,
          // Tình trạng đã có ở ô Khách hàng
          stage: false,
          opsStatus: false,
          ...(showSales ? {} : { salesId: false }),
        }}
        facets={[
          {
            columnId: "status",
            label: "Booking",
            options: STATUS_KEYS.map((s) => ({
              value: s,
              label: STATUS_LABEL[s],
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
          { columnId: "channel", label: "Kênh bán", options: channelFilterOptions(partners) },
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
          ...(showCommission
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
