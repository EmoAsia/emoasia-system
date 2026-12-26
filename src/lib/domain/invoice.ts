/**
 * Invoice gửi khách (docs/INVOICE.md) — theo mẫu invoice của sales, linh hoạt:
 * - nhiều invoice / booking (mỗi invoice cho 1 người trả hoặc 1 phần dịch vụ), USD hoặc VND;
 * - Package Rate (1) + Other Service (2), mỗi dòng có FOC (khách miễn phí);
 * - cọc X% land tour + Y% dịch vụ khác (vé máy bay thường 100%) → Total deposit;
 * - đợt thanh toán tuỳ ý: đợt cọc / đợt còn lại, số tiền cố định hoặc "tự tính" phần còn thiếu,
 *   "chốt theo số đã nhận" (đợt trả thiếu → phần thiếu dồn sang đợt tự tính sau, như "The rest deposit");
 * - giảm trừ / phụ thu sau Remaining balance (vd. "Offered bank fee" −50) → Total remaining balance;
 * - tiền khách trả phân bổ lần lượt vào các đợt → trạng thái từng đợt (đã trả ngày …, một phần, quá hạn…).
 * Hàm thuần, có test (tests/invoice.test.ts).
 */
import { addDays, diffDays } from "./dates";
import { bookingToVnd, sellingPrice } from "./finance/price";
import { childAgeEn, type Ages } from "./guests";
import { guestSplit, hasChildRate, type GuestSplit } from "./quote";
import type { Booking, ID, ISODate, Payment, PaymentFee } from "./types";
import { isSmallRest, type DueState } from "./schedule";

export const INVOICE_GROUPS = ["PACKAGE", "OTHER"] as const;
export type InvoiceGroup = (typeof INVOICE_GROUPS)[number];
export const INVOICE_GROUP_LABEL: Record<InvoiceGroup, string> = { PACKAGE: "Package Rate (1)", OTHER: "Other Service (2)" };

export const INVOICE_CURRENCIES = ["USD", "VND"] as const;
export type InvoiceCurrency = (typeof INVOICE_CURRENCIES)[number];
export const DOC_MODES = ["INVOICE", "RECEIPT"] as const;
export type DocMode = (typeof DOC_MODES)[number];
export const DOC_MODE_LABEL: Record<DocMode, string> = { INVOICE: "Invoice", RECEIPT: "Receipt" };
export type InvoiceStatus = "DRAFT" | "SENT" | "VOID";
export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = { DRAFT: "Nháp", SENT: "Đã gửi", VOID: "Đã huỷ" };

export interface InvoiceLine {
  group: InvoiceGroup;
  description: string;
  pax: number;
  /** Số khách miễn phí (Free of charge) — tính tiền pax − foc */
  foc?: number;
  /** Đơn giá theo tiền tệ của invoice */
  unitPrice: number;
}

export interface InvoiceAdjustment {
  label: string;
  /** Âm = giảm trừ, dương = phụ thu */
  amount: number;
  /** Phí thanh toán theo phương thức (mỗi invoice tối đa 1 dòng): khoản thu bù phí cổng, không thuộc giá bán, không tính KPI */
  fee?: InvoiceFee;
}

export const FEE_PARTS = ["ALL", "DEPOSIT", "BALANCE"] as const;
export type FeePart = (typeof FEE_PARTS)[number];
export const FEE_PART_LABEL: Record<FeePart, string> = { ALL: "Cả invoice", DEPOSIT: "Phần cọc", BALANCE: "Phần còn lại" };
export interface InvoiceFee {
  method: string;
  /** Trống = sales tự ghi số tiền (`amount` của dòng) */
  pct?: number | null;
  /** Cộng thêm số cố định, VND */
  fixed?: number;
  /** Phần tiền khách trả bằng phương thức này */
  on: FeePart;
}

export type InstallmentPart = "DEPOSIT" | "BALANCE";
export const INSTALLMENT_PART_LABEL: Record<InstallmentPart, string> = { DEPOSIT: "Cọc", BALANCE: "Còn lại" };

export interface Installment {
  id: string;
  part: InstallmentPart;
  label: string;
  /** Trống = ngày đến (tự theo booking khi dời ngày) */
  dueDate?: ISODate | null;
  /** Trống = tự tính phần còn thiếu (cọc: tổng cọc − các đợt cọc trước; còn lại: tổng − các đợt trước) */
  amount?: number | null;
  /** Chốt theo số đã nhận: đợt trả thiếu thì coi như xong, phần thiếu dồn sang đợt tự tính sau */
  settle?: boolean;
}

export interface InvoiceParty {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
}

export interface CustomerInvoice {
  id: ID;
  bookingId: ID;
  invoiceNo: string;
  title?: string;
  issuedDate: ISODate;
  currency: InvoiceCurrency;
  /** VND / USD: quy đổi tiền khách trả (và quy VND cho báo cáo) */
  fxRate: number;
  billTo?: InvoiceParty;
  lines: InvoiceLine[];
  depositLandPct: number;
  depositOtherPct: number;
  installments: Installment[];
  adjustments: InvoiceAdjustment[];
  docMode: DocMode;
  notes?: string;
  status: InvoiceStatus;
  /** Mã link khách /i/<token>, DB cấp lúc tạo (db/0176) */
  token: string;
  sentAt?: string;
  versions: InvoiceVersion[];
  viewCount: number;
  firstViewedAt?: string;
  lastViewedAt?: string;
  createdById?: ID;
  createdAt?: string;
  updatedAt?: string;
}

// ---------- Tiền ----------

const round = (n: number) => Math.round(n);
/** Làm tròn theo tiền tệ: USD 2 số lẻ, VND nguyên */
export const roundInv = (cur: InvoiceCurrency, n: number) => (cur === "USD" ? Math.round(n * 100) / 100 : Math.round(n));
export const lineCharged = (l: Pick<InvoiceLine, "pax" | "foc">) => Math.max(0, (l.pax || 0) - (l.foc || 0));
export function lineTotal(l: Pick<InvoiceLine, "pax" | "foc" | "unitPrice">, cur: InvoiceCurrency): number {
  const n = lineCharged(l) * (l.unitPrice || 0);
  // Đơn giá USD là tổng chẵn chia đầu khách (3 × 333,33): giữ tổng chẵn 1.000, không in 999,99
  return cur === "USD" && Math.abs(n - Math.round(n)) <= 0.005 * lineCharged(l) + 1e-9 ? Math.round(n) : roundInv(cur, n);
}

export const fmtUsd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", Number.isInteger(n) ? undefined : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const fmtVnd = (n: number) => `${n < 0 ? "-" : ""}${Math.abs(Math.round(n)).toLocaleString("en-US")} VND`;
export const fmtInv = (cur: InvoiceCurrency, n: number) => (cur === "VND" ? fmtVnd(n) : fmtUsd(n));

type PayLike = Pick<Payment, "kind" | "amount" | "currency" | "originalAmount"> & { date?: ISODate };

/** 1 khoản khách trả quy về tiền tệ của invoice (có dấu: hoàn tiền là âm) */
export function paymentInCurrency(p: PayLike, cur: InvoiceCurrency, fxRate: number): number {
  const v = cur === "VND" ? p.amount : p.currency === "USD" && p.originalAmount ? p.originalAmount : p.amount / (fxRate || 1);
  return p.kind === "REFUND" ? -v : v;
}

/** Tiền khách đã trả quy USD: khoản USD lấy đúng số USD; khoản VND chia tỷ giá của invoice */
export function receivedUsd(payments: PayLike[], fxRate: number): number {
  return roundInv("USD", payments.reduce((t, p) => t + paymentInCurrency(p, "USD", fxRate), 0));
}

/** Quy số tiền của invoice ra VND */
export const toVnd = (inv: Pick<CustomerInvoice, "currency" | "fxRate">, n: number) => round(inv.currency === "VND" ? n : n * (inv.fxRate || 1));

// ---------- Tổng ----------

export interface InvoiceTotals {
  package: number;
  other: number;
  /** Tổng dịch vụ (1) + (2) */
  subtotal: number;
  depositLand: number;
  depositOther: number;
  totalDeposit: number;
  /** subtotal − cọc */
  remaining: number;
  adjustments: number;
  /** Phí thanh toán (đã nằm trong adjustments, total); phần thu cùng đợt cọc (đã nằm trong totalDeposit) */
  fee: number;
  depositFee: number;
  /** Tổng phải trả = subtotal + giảm trừ / phụ thu */
  total: number;
  /** total − cọc */
  totalRemaining: number;
}

/** Phí thanh toán của invoice và phần thu cùng đợt cọc. `deposit` = tiền cọc chưa kể phí */
function feeOf(inv: { currency: InvoiceCurrency; fxRate?: number; adjustments?: InvoiceAdjustment[] }, goods: number, deposit: number): { fee: number; depositFee: number } {
  const a = inv.adjustments?.find((x) => x.fee), r = (n: number) => roundInv(inv.currency, n);
  if (!a?.fee || goods <= 0) return { fee: 0, depositFee: 0 };
  const { pct, fixed, on } = a.fee, dep = Math.min(deposit, goods);
  const base = on === "DEPOSIT" ? dep : on === "BALANCE" ? goods - dep : goods;
  const fee = r(pct == null ? a.amount : (base * pct) / 100 + (base > 0 ? (fixed ?? 0) / (inv.currency === "USD" ? inv.fxRate || 1 : 1) : 0));
  return { fee, depositFee: on === "BALANCE" ? 0 : on === "DEPOSIT" ? fee : r((fee * dep) / goods) };
}
export const feeLabel = (f: Pick<InvoiceFee, "method" | "pct">) => `Payment fee – ${f.method}${f.pct ? ` ${f.pct}%` : ""}`;
/** Giảm trừ / phụ thu với dòng phí đã tính ra tiền — để lưu và in */
export const resolvedAdjustments = (inv: Pick<CustomerInvoice, "currency" | "adjustments">, t: Pick<InvoiceTotals, "fee">): InvoiceAdjustment[] =>
  inv.adjustments.map((a) => (a.fee ? { ...a, label: feeLabel(a.fee), amount: t.fee } : a));
/** Dòng phí thanh toán theo cấu hình của phương thức; phương thức không thu phí = undefined */
export function feeLine(fees: PaymentFee[] | undefined, method: string | undefined, on: FeePart = "ALL"): InvoiceAdjustment | undefined {
  const f = method ? fees?.find((x) => x.method === method && (x.pct > 0 || x.fixed > 0)) : undefined;
  return f && { label: feeLabel(f), amount: 0, fee: { method: f.method, pct: f.pct, ...(f.fixed ? { fixed: f.fixed } : {}), on } };
}

/** `typedDeposit`: sales tự ghi số tiền mọi đợt cọc → khối tổng theo số đó, phí nằm ở phần còn lại */
export function invoiceTotals(inv: Pick<CustomerInvoice, "currency" | "lines" | "depositLandPct" | "depositOtherPct"> & { adjustments?: InvoiceAdjustment[]; fxRate?: number }, typedDeposit?: number): InvoiceTotals {
  const r = (n: number) => roundInv(inv.currency, n);
  const sum = (g: InvoiceGroup) => r(inv.lines.filter((l) => l.group === g).reduce((t, l) => t + lineTotal(l, inv.currency), 0));
  const pkg = sum("PACKAGE");
  const other = sum("OTHER");
  // Cọc theo % làm tròn chẵn đô ($209 thay vì $209.40); 100% thì đúng cả số lẻ
  const deposit = (n: number, pct: number) => (pct >= 100 ? n : Math.min(n, round((n * pct) / 100)));
  const depositLand = deposit(pkg, inv.depositLandPct);
  const depositOther = deposit(other, inv.depositOtherPct);
  const subtotal = r(pkg + other);
  const others = r((inv.adjustments ?? []).reduce((t, a) => t + (a.fee ? 0 : a.amount || 0), 0));
  const byPct = r(depositLand + depositOther), typed = typedDeposit !== undefined && Math.abs(typedDeposit - byPct) > 0.5;
  const f = feeOf(inv, r(subtotal + others), typed ? typedDeposit : byPct);
  // Số cọc sales tự ghi là đúng số sẽ thu ở đợt cọc
  const depositFee = typedDeposit !== undefined ? 0 : f.depositFee;
  const totalDeposit = r((typed ? typedDeposit : byPct) + depositFee);
  const adjustments = r(others + f.fee);
  return {
    package: pkg, other, subtotal, depositLand, depositOther, totalDeposit,
    remaining: r(subtotal - totalDeposit),
    adjustments, fee: f.fee, depositFee,
    total: r(subtotal + adjustments),
    totalRemaining: r(subtotal + adjustments - totalDeposit),
  };
}

// ---------- Đợt thanh toán ----------

let seq = 0;
export const newInstallmentId = () => `i${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Lịch mặc định: 1 đợt cọc (3 ngày sau ngày xuất, không quá ngày đến) + phần còn lại vào ngày đến */
export function defaultInstallments(issued: ISODate, arrival: ISODate): Installment[] {
  const due = addDays(issued, 3);
  return [
    { id: "dep1", part: "DEPOSIT", label: "Deposit", dueDate: due < arrival ? due : arrival, amount: null },
    { id: "bal", part: "BALANCE", label: "Remaining balance", dueDate: null, amount: null },
  ];
}

/** Đợt cọc trước, đợt còn lại sau (giữ thứ tự trong từng phần) */
export const orderedInstallments = (list: Installment[]) => [...list.filter((x) => x.part === "DEPOSIT"), ...list.filter((x) => x.part !== "DEPOSIT")];

export interface InstallmentStatus extends Omit<Installment, "amount" | "dueDate"> {
  /** Số tiền đã tính (tự tính / chốt theo số đã nhận) */
  amount: number;
  /** Số tiền theo lịch, trước khi chốt theo số đã nhận */
  planned: number;
  auto: boolean;
  /** Đợt chốt theo số đã nhận và đã bị giảm theo số thực nhận */
  settled: boolean;
  dueDate: ISODate;
  covered: number;
  remaining: number;
  /** Khách đã báo trả, chờ Kế toán xác nhận (trang khách: "Payment being verified") */
  verifying?: boolean;
  /** Ngày khoản tiền làm đủ đợt này */
  paidOn?: ISODate;
  state: DueState;
}

export interface InvoiceCalc extends InvoiceTotals {
  installments: InstallmentStatus[];
  /** Tổng các đợt (khác total → cảnh báo) */
  scheduled: number;
  received: number;
  balanceDue: number;
  /** Đã trả đủ — thiếu số lẻ (phí chuyển khoản, `isSmallRest`) vẫn là đủ, không đòi khách */
  paidInFull: boolean;
  /** Khách trả thừa */
  overpaid: number;
  /** Các khoản đã nhận (theo tiền tệ invoice) — dùng cho Receipt */
  receipts: { date: ISODate; amount: number; refund: boolean }[];
}

export interface CalcContext {
  /** Các khoản khách trả thuộc invoice này */
  payments: PayLike[];
  /** Ngày đến (hạn của đợt không ghi ngày) */
  arrival: ISODate;
  today: ISODate;
  soonDays?: number;
}

export function computeInvoice(
  inv: Pick<CustomerInvoice, "lines" | "depositLandPct" | "depositOtherPct" | "adjustments" | "installments" | "currency" | "fxRate" | "issuedDate">,
  ctx: CalcContext,
): InvoiceCalc {
  const r = (n: number) => roundInv(inv.currency, n);
  const small = (amount: number, rest: number) => isSmallRest(amount, rest, inv.currency === "USD" ? 1 : inv.fxRate || undefined);
  const fixed = (x: Installment) => x.amount !== null && x.amount !== undefined && !Number.isNaN(x.amount);
  const list = orderedInstallments(inv.installments.length ? inv.installments : defaultInstallments(inv.issuedDate, ctx.arrival));
  const deposits = list.filter((x) => x.part === "DEPOSIT");
  // Sales tự ghi số tiền cọc: khối tổng theo số đó, không theo % (chứng từ không in hai số cọc khác nhau)
  const t = invoiceTotals(inv, deposits.every(fixed) ? r(deposits.reduce((s, x) => s + x.amount!, 0)) : undefined);
  const soon = ctx.soonDays ?? 7;
  const pays = [...ctx.payments]
    .map((p) => ({ date: p.date ?? ctx.today, amount: paymentInCurrency(p, inv.currency, inv.fxRate), refund: p.kind === "REFUND" }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const received = r(pays.reduce((s, p) => s + p.amount, 0));
  const balanceDue = r(t.total - received);
  const paidInFull = balanceDue <= 0.5 || small(t.total, balanceDue);
  // Ngày tiền cộng dồn đạt mức x
  const reachedOn = (x: number) => {
    let run = 0;
    for (const p of pays) {
      run += p.amount;
      if (run >= x - 0.5) return p.date;
    }
    return undefined;
  };

  const out: InstallmentStatus[] = [];
  let cum = 0;
  let depSum = 0;
  list.forEach((x, i) => {
    const auto = !fixed(x);
    const planned = auto ? Math.max(0, r(x.part === "DEPOSIT" ? Math.min(t.totalDeposit, t.total) - depSum : t.total - cum)) : r(x.amount as number);
    const available = Math.max(0, r(received - cum));
    const covered0 = Math.min(planned, available);
    // Thiếu số lẻ (phí chuyển khoản): dồn sang đợt tự tính sau, không báo khách còn nợ $3 của đợt cọc
    const roll = small(planned, r(planned - covered0)) && list.slice(i + 1).some((y) => !fixed(y));
    const settled = (!!x.settle || roll) && covered0 > 0.5 && covered0 < planned - 0.5;
    const amount = settled ? covered0 : planned;
    const covered = Math.min(amount, available);
    cum = r(cum + amount);
    if (x.part === "DEPOSIT") depSum = r(depSum + amount);
    const rest = r(amount - covered);
    const paid = rest <= 0.5 || paidInFull;
    const dueDate = x.dueDate || ctx.arrival;
    const days = diffDays(ctx.today, dueDate);
    let state: DueState;
    if (paid) state = "PAID";
    else if (days < 0) state = "OVERDUE";
    else if (days <= soon) state = covered > 0 ? "PARTIAL" : "DUE_SOON";
    else state = covered > 0 ? "PARTIAL" : "UPCOMING";
    out.push({
      id: x.id, part: x.part, label: x.label, settle: x.settle, amount, planned, auto, settled, dueDate, covered, remaining: rest, state,
      paidOn: paid && amount > 0 ? reachedOn(cum - rest) : undefined,
    });
  });
  return {
    ...t,
    installments: out,
    scheduled: cum,
    received,
    balanceDue,
    paidInFull,
    overpaid: Math.max(0, -balanceDue),
    receipts: pays.map((p) => ({ ...p, amount: r(Math.abs(p.amount)) })),
  };
}

/**
 * Dựng lại dòng tiền theo giá mới: đợt khách đã trả đủ thì chốt theo số đã nhận, phần tăng dồn sang đợt tự tính sau —
 * không thì cọc đã trả thành "còn thiếu, quá hạn" vì % cọc tính trên tổng mới.
 * `reported` = tính cả khoản khách đã báo trả, chờ Kế toán xác nhận: đợt đủ nhờ khoản đó giữ đúng số tiền khách đã được báo.
 */
export function keepPaidInstallments(list: Installment[], calc: Pick<InvoiceCalc, "installments">, reported = calc): Installment[] {
  const paidIn = (c: Pick<InvoiceCalc, "installments">) => new Map(c.installments.filter((x) => x.state === "PAID" && x.covered > 0).map((x) => [x.id, x.amount]));
  const paid = paidIn(calc), told = paidIn(reported);
  const ordered = orderedInstallments(list);
  return list.map((x) => {
    if (!ordered.slice(ordered.indexOf(x) + 1).some((y) => y.amount == null)) return x;
    return paid.has(x.id) ? { ...x, settle: true } : told.has(x.id) ? { ...x, amount: told.get(x.id)! } : x;
  });
}

/** Tiền khách trả thuộc invoice: gán đúng invoice; booking chỉ có 1 invoice còn hiệu lực thì cả khoản chưa gán */
export function invoicePayments<P extends { invoiceId?: ID }>(inv: Pick<CustomerInvoice, "id">, bookingPayments: P[], activeInvoices: number): P[] {
  return bookingPayments.filter((p) => p.invoiceId === inv.id || (!p.invoiceId && activeInvoices === 1));
}

// ---------- Tạo mới ----------

/** Phụ thu phòng đơn đã nằm trong giá land của booking: số khách + mức / khách */
export interface InvoiceSingle {
  guests: number;
  vnd: number;
  usd: number;
}

/** Báo giá chốt quyết định dòng invoice: phụ thu phòng đơn, % giá trẻ em, khách miễn phí */
export interface InvoiceSplit extends Partial<Pick<GuestSplit, "childPct" | "childAirPct" | "foc">> {
  single?: InvoiceSingle;
}

/** Đơn giá người lớn + trẻ em (bằng `pct` % người lớn) nhân lên đúng `total`: giá chẵn như trên báo giá nếu khớp, không thì phần lẻ dồn vào giá trẻ em */
function childUnits(total: number, adults: number, children: number, pct: number, cents: boolean): [number, number] {
  const r = (n: number) => (cents ? Math.round(n * 100) / 100 : round(n));
  const kid = (a: number) => round((a * pct) / 100);
  const shares = adults + (children * pct) / 100;
  const near = round(total / shares);
  const a = [near, near - 1, near + 1].find((x) => Math.abs(x * adults + kid(x) * children - total) < 0.005);
  if (a !== undefined) return [a, kid(a)];
  const adult = r(total / shares);
  return [adult, pct > 0 ? r((total - adult * adults) / children) : 0];
}

const childSuffix = (ages: Ages) => ` – child (${childAgeEn(ages)})`;
const CHILD_SUFFIX_RE = / – child \(\d+–\d+ years\)$/;

/** Dòng mặc định từ booking (giá theo tiền tệ booking → tiền tệ invoice); sales sửa lại mô tả / tách dòng trước khi gửi */
export function defaultInvoiceLines(
  b: Pick<Booking, "adults" | "children" | "startDate" | "endDate" | "landTourVN" | "landTourIntl" | "airfare" | "currency" | "fxRate"> & Ages,
  fxRate: number,
  currency: InvoiceCurrency = "USD",
  split?: InvoiceSplit,
): InvoiceLine[] {
  const g = guestSplit({ adults: b.adults || 0, children: b.children || 0, foc: split?.foc, childPct: split?.childPct, childAirPct: split?.childAirPct });
  const days = Math.round((Date.parse(b.endDate) - Date.parse(b.startDate)) / 86_400_000) + 1;
  const from = b.currency ?? "VND";
  // Cùng tiền tệ: giữ nguyên; khác: qua VND (tỷ giá booking để ra VND, tỷ giá invoice để ra USD)
  const conv = (n: number) => (from === currency ? n : currency === "VND" ? bookingToVnd(b, n) : n / (fxRate || 1));
  // USD giữ đúng số booking: giá / khách lẻ thì để 2 số thập phân (1.000 / 3 = 333,33 → tổng vẫn 1.000), không làm tròn chẵn đô
  const cents = currency === "USD" && from === "USD";
  const all = { pax: g.pax, ...(g.foc ? { foc: g.foc } : {}) };
  const each = (total: number) => (cents ? Math.round((total / g.payers) * 100) / 100 : round(total / g.payers));
  // Trẻ em trả khác người lớn → dòng Child riêng ngay dưới dòng người lớn
  const byAge = (group: InvoiceLine["group"], description: string, total: number, pct: number): InvoiceLine[] => {
    if (!g.children || pct >= 100) return [{ group, description, ...all, unitPrice: each(total) }];
    const [adult, child] = childUnits(total, g.adults, g.children, pct, cents);
    return [
      { group, description, ...all, pax: g.adults + g.foc, unitPrice: adult },
      { group, description: `${description}${childSuffix(b)}`, pax: g.children, unitPrice: child },
    ];
  };
  const tour = (description: string, total: number) => byAge("PACKAGE", description, total, g.childPct);
  const lines: InvoiceLine[] = [];
  // Giá land của booking gồm cả phụ thu phòng đơn → tách dòng riêng, phần còn lại chia theo khách (tổng giữ nguyên)
  const { single } = split ?? {};
  const unit = single ? (currency === "USD" ? single.usd : Math.round(single.vnd)) : 0;
  const extra = single ? unit * single.guests : 0;
  const land = conv(b.landTourVN), name = `${days}-day tour Vietnam`;
  if (extra > 0 && land > extra) lines.push(...tour(name, land - extra), { group: "PACKAGE", description: "Single supplement", pax: single!.guests, unitPrice: unit });
  else if (b.landTourVN > 0) lines.push(...tour(name, land));
  if (b.landTourIntl > 0) lines.push(...tour("Land tour (international)", conv(b.landTourIntl)));
  if (b.airfare > 0) lines.push(...byAge("OTHER", "Flights", conv(b.airfare), g.childAirPct));
  return lines;
}

/** Đổi tiền tệ invoice: quy đơn giá, giảm trừ / phụ thu, số tiền đợt cố định theo tỷ giá invoice (USD 2 số lẻ; USD có số lẻ ra VND thì làm tròn nghìn) */
export function invoiceInCurrency<T extends Pick<CustomerInvoice, "currency" | "fxRate" | "lines" | "adjustments" | "installments">>(inv: T, to: InvoiceCurrency): T {
  if (inv.currency === to) return inv;
  const conv = (n: number) => (to === "USD" ? Math.round((n / inv.fxRate) * 100) / 100 : Number.isInteger(n) ? Math.round(n * inv.fxRate) : Math.round((n * inv.fxRate) / 1000) * 1000);
  return {
    ...inv, currency: to,
    lines: inv.lines.map((l) => ({ ...l, unitPrice: conv(l.unitPrice) })),
    adjustments: inv.adjustments.map((a) => ({ ...a, amount: conv(a.amount) })),
    installments: inv.installments.map((x) => (x.amount == null ? x : { ...x, amount: conv(x.amount) })),
  };
}

/** Phần giá bán chưa có trong invoice nào (theo tiền tệ invoice sắp tạo); undefined = đã đủ, chỉ lệch làm tròn */
export function uninvoiced(b: Parameters<typeof defaultInvoiceLines>[0], others: Pick<CustomerInvoice, "lines" | "currency" | "fxRate" | "depositLandPct" | "depositOtherPct">[], fxRate: number, currency: InvoiceCurrency): number | undefined {
  const price = sellingPrice(b);
  // Cùng tiền tệ thì so đúng số, khác thì qua VND (booking USD: tỷ giá booking)
  const rate = (cur: InvoiceCurrency, fx: number) => (cur === "VND" ? 1 : b.currency === "USD" ? b.fxRate || 1 : fx || 1);
  const left = price - others.reduce((t, x) => t + invoiceTotals(x).subtotal * rate(x.currency, x.fxRate), 0);
  if (left <= priceTolerance(price)) return undefined;
  const v = left / rate(currency, fxRate);
  return currency === "USD" ? Math.round(v * 100) / 100 : Math.round(v);
}

type InvoiceBasis = Parameters<typeof defaultInvoiceLines>[0];

/** Tỷ giá invoice theo booking: booking tính bằng USD dùng tỷ giá booking, không thì giữ tỷ giá của invoice */
export const invoiceRate = (inv: Pick<CustomerInvoice, "fxRate">, b: Pick<Booking, "currency" | "fxRate">) => (b.currency === "USD" && b.fxRate ? b.fxRate : inv.fxRate);

/** Dòng app tự sinh từ giá booking (defaultInvoiceLines); còn lại là dòng sales tự thêm */
const isAutoLine = (l: Pick<InvoiceLine, "description">) => /^(\d+-day tour Vietnam|Single supplement|Land tour \(international\)|Flights|International flight)$/.test(l.description.replace(CHILD_SUFFIX_RE, ""));

/** Dòng invoice dựng lại theo giá, số khách, số ngày hiện tại của booking; giữ dòng sales tự thêm */
export const linesFromBooking = (inv: Pick<CustomerInvoice, "lines" | "currency" | "fxRate">, b: InvoiceBasis, split?: InvoiceSplit): InvoiceLine[] =>
  [...defaultInvoiceLines(b, invoiceRate(inv, b), inv.currency, split), ...inv.lines.filter((l) => !isAutoLine(l))];

const lineKey = (l: InvoiceLine) => [l.group, l.description, l.pax, l.foc || 0, l.unitPrice].join("|");
export const sameInvoiceLines = (a: InvoiceLine[], b: InvoiceLine[]) => a.length === b.length && a.every((l, i) => lineKey(l) === lineKey(b[i]));

/** Invoice còn đúng bản app tự sinh từ booking (chưa ai sửa dòng, thêm giảm trừ; phí thanh toán tự tính theo giá mới) → đổi giá booking thì tính lại được */
export const invoiceFollowsBooking = (inv: Pick<CustomerInvoice, "lines" | "currency" | "fxRate" | "adjustments">, b: InvoiceBasis, split?: InvoiceSplit) =>
  !inv.adjustments?.some((a) => !a.fee) && sameInvoiceLines(inv.lines, defaultInvoiceLines(b, inv.fxRate, inv.currency, split));

/** Số invoice: <code booking>-INV<n> */
export const invoiceNumber = (code: string, n: number) => `${code}-INV${n}`;

/** Số invoice chưa dùng tiếp theo của booking */
export function nextInvoiceNumber(code: string, existing: string[]): string {
  let n = existing.filter((x) => x.startsWith(`${code}-INV`)).length + 1;
  while (existing.includes(invoiceNumber(code, n))) n++;
  return invoiceNumber(code, n);
}

// ---------- Bản gửi khách ----------

/** Dữ liệu dựng 1 invoice / receipt (bản đang có hoặc bản đã gửi lưu lại) */
export interface InvoiceDocData {
  mode: DocMode;
  invoiceNo: string;
  title?: string;
  issuedDate: ISODate;
  currency: InvoiceCurrency;
  /** Số booking (EA26-0142); bản gửi trước 12/2026 lưu code tour */
  code: string;
  customer: InvoiceParty;
  lines: InvoiceLine[];
  depositLandPct: number;
  depositOtherPct: number;
  adjustments: InvoiceAdjustment[];
  notes?: string;
  calc: InvoiceCalc;
  status?: InvoiceStatus;
  /** Booking đã huỷ: không mời trả tiền nữa, chỉ hiện khoản đã nhận / đã hoàn */
  bookingCancelled?: boolean;
  /** Ngày lập bản (receipt: tính tới ngày này) */
  asOf: ISODate;
}

export interface InvoiceVersion {
  n: number;
  mode: DocMode;
  sentAt: string;
  sentById?: ID;
  data: InvoiceDocData;
}

/**
 * Nội dung hiện tại khác bản khách đã nhận (giá, giảm trừ, cọc, lịch, người trả, notes). Không tính tiền khách trả thêm;
 * đợt tự tính ăn theo tổng và % cọc nên không so riêng.
 */
export function changedSinceSent(last: InvoiceDocData, now: InvoiceDocData): boolean {
  const key = (d: InvoiceDocData) => JSON.stringify([
    d.currency, d.title ?? "", d.customer.name, d.notes ?? "", d.depositLandPct, d.depositOtherPct, d.calc.total,
    d.lines.map(lineKey), d.adjustments.map((a) => [a.label, a.amount]),
    d.calc.installments.map((x) => [x.part, x.label, x.dueDate, x.auto ? null : x.planned ?? x.amount]),
  ]);
  return key(last) !== key(now);
}

/** Lệch dưới mức này (VND) giữa invoice và giá bán chỉ là làm tròn */
export const priceTolerance = (bookingPrice: number) => Math.max(100_000, bookingPrice * 0.005);

/** Phần của invoice để so với giá bán: phí thanh toán là thu thêm, không phải lệch giá */
export const goodsTotal = (c: Pick<InvoiceTotals, "total" | "fee">) => c.total - c.fee;

/** So tổng các invoice (quy VND) với giá bán booking; trả về chênh lệch nếu đáng kể */
export function priceGap(invoicesVnd: number, bookingPrice: number): number | undefined {
  const gap = invoicesVnd - bookingPrice;
  return Math.abs(gap) > priceTolerance(bookingPrice) ? gap : undefined;
}
