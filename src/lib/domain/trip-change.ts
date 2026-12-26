import type { FormItem, FormSnap } from "./booking-form";
import { addDays, diffDays, fmtDate } from "./dates";
import type { Flight } from "./flights";
import { partyText } from "./guests";
import { invoiceFollowsBooking, invoiceRate, linesFromBooking, sameInvoiceLines, type CustomerInvoice, type InvoiceSplit } from "./invoice";
import { outOfTour } from "./ops";
import { childPricedApart, type Quote } from "./quote";
import { needsReconfirm, shiftDates, type Assignment } from "./resources";
import type { Booking, ISODate, OpsService, ServiceCategory } from "./types";

/**
 * Đổi ngày / số khách / giá của booking: tính trước mọi thứ ăn theo — dịch vụ, Booking form, phân công, chương trình, invoice,
 * hạn chốt dịch vụ. Hộp thoại (Sửa booking, Dời ngày tour) báo `impact` trước khi lưu; lúc lưu áp đúng `plan` đó
 * (`src/lib/data/trip-change.ts`), nên hai chỗ không nói khác nhau.
 */

export const TRIP_MAX_DAYS = 60;
const YEARS_BACK = 2, YEARS_AHEAD = 3;

/** Ngày tour vô lý (gõ nhầm năm, tour quá dài). `was`: ngày đang có — không đổi thì không bắt lỗi (booking cũ import) */
export function tripDatesError(v: { startDate: ISODate; endDate: ISODate }, today: ISODate, was?: { startDate: ISODate; endDate: ISODate }): Partial<Record<"startDate" | "endDate", string>> | undefined {
  if (v.endDate < v.startDate) return { endDate: "Ngày về phải sau ngày đến" };
  if (was && was.startDate === v.startDate && was.endDate === v.endDate) return undefined;
  if (v.startDate < addDays(today, -365 * YEARS_BACK) || v.startDate > addDays(today, 365 * YEARS_AHEAD)) return { startDate: `Kiểm tra lại năm: ngày đến ${fmtDate(v.startDate)}` };
  const days = diffDays(v.startDate, v.endDate) + 1;
  if (days > TRIP_MAX_DAYS) return { endDate: `Tour ${days} ngày, tối đa ${TRIP_MAX_DAYS} ngày` };
  return undefined;
}

type TripDates = Pick<Booking, "startDate" | "endDate">;
type Dated = { date?: ISODate | null; checkOut?: ISODate | null };

const inTour = (x: Dated, b: TripDates) => !!x.date && x.date >= b.startDate && x.date <= b.endDate;

/**
 * Dòng dời theo tour: trong ngày tour cũ, và cả đêm trước / đêm sau. Dòng ngoài ngày cũ nhưng đã nằm trong ngày mới
 * là dòng người soạn nhập đúng từ trước → giữ.
 */
export const movesWithTour = (x: Dated, was: TripDates, next: TripDates) => inTour(x, was) || !inTour(x, next);

/** Loại tính theo đầu khách — đổi số khách thì số lượng đổi theo nếu đang đúng bằng số khách cũ */
const PER_PAX: ReadonlySet<ServiceCategory> = new Set(["JOIN_TOUR", "MEAL", "TICKET", "FLIGHT", "VISA"]);
type Pax = Pick<Booking, "adults" | "children">;
const pax = (b: Pax) => b.adults + b.children;

export function paxQuantity(x: { category: ServiceCategory; quantity: number }, was: Pax, next: Pax): number | undefined {
  if (!PER_PAX.has(x.category)) return undefined;
  const n = Number(x.quantity);
  // Trẻ em miễn vé: số lượng đang bằng số người lớn thì theo số người lớn
  const to = n === pax(was) ? pax(next) : was.children > 0 && n === was.adults ? next.adults : n;
  return to !== n && to > 0 ? to : undefined;
}

export type TripBasis = TripDates & Pax & Pick<Booking, "landTourVN" | "landTourIntl" | "airfare" | "currency" | "fxRate">;

export interface TripRows {
  services: OpsService[];
  items: FormItem[];
  /** Dòng của bản Booking form đã gửi gần nhất */
  sent?: FormSnap[];
  assignments: (Assignment & { name: string })[];
  /** Lịch của chính những người đó ở booking khác còn chạy */
  busy: (Assignment & { booking: string })[];
  invoices: CustomerInvoice[];
  /** Đã có tiền khách (kể cả đang chờ Kế toán xác nhận) */
  hasMoney: boolean;
  /** Bản chính chia dòng invoice thế nào: phụ thu phòng đơn, giá trẻ em, khách miễn phí */
  split?: InvoiceSplit;
  /** Đổi bản chính cùng lúc: cách chia của bản mới */
  nextSplit?: InvoiceSplit;
  /** Đơn giá danh mục ở ngày mới của dòng đang đúng giá danh mục ngày cũ; trống = giữ (giá điều hành tự nhập, không đổi mùa) */
  priceAt?: (s: OpsService, to: { date?: ISODate; checkOut?: ISODate }, pax: number) => number | undefined;
  quotes: Pick<Quote, "id" | "revision" | "status" | "startDate" | "adults" | "children" | "customerConfirmedAt">[];
  flights: Pick<Flight, "direction" | "flightNo" | "depDate" | "arrDate">[];
  /** Dịch vụ đã trả tiền NCC / đang nằm trong đề nghị thanh toán còn mở */
  paidServices: string[];
  requestedServices: string[];
}

export interface TripImpact {
  /** Dịch vụ + chương trình dời mấy ngày (0 = giữ ngày) */
  delta: number;
  datesChanged: boolean;
  /** Đổi ngày đến và có thứ dời được → hộp thoại hỏi dời / giữ */
  askShift: boolean;
  moved: number;
  reconfirm: number;
  /** Trong số phải xác nhận lại: đã trả tiền NCC, đang chờ Kế toán chi */
  paid: number;
  requested: number;
  outside: string[];
  /** Dòng lấy lại giá danh mục theo ngày mới (khác mùa) */
  repriced: { name: string; from: number; to: number }[];
  assignments: number;
  clashes: string[];
  quotes: number[];
  /** Khách đã xác nhận bản chính theo ngày cũ → link hỏi lại */
  reconfirmProgram?: number;
  paxFrom?: number;
  paxTo?: number;
  quantities: number;
  /** Đã gửi điều hành: số lượng mới nằm ở nháp Booking form tới khi Gửi cập nhật */
  quantitiesUnsent: boolean;
  hotels: number;
  vehicles: number;
  /** Bản chính còn tính cho số khách cũ */
  programPax?: { revision: number; pax: number };
  samePrice: boolean;
  invoicesSynced: string[];
  invoicesOff: string[];
  installments: number;
  cutOffDate?: ISODate;
  flights: string[];
}

export interface TripPlan {
  services: { id: string; patch: Record<string, unknown> }[];
  items: { id: string; patch: Record<string, unknown> }[];
  sent?: FormSnap[];
  assignments: { id: string; patch: Record<string, unknown> }[];
  quotes: { id: string; patch: { startDate: ISODate; reconfirm: boolean; draft: boolean } }[];
  invoices: { id: string; patch: Partial<Pick<CustomerInvoice, "lines" | "fxRate" | "installments">> }[];
  cutOffDate?: ISODate;
  impact: TripImpact;
}

/**
 * Đổi ngày đến mà giữ ngày về = khách đến sớm / muộn hơn, các ngày sau đã đặt giữ nguyên → không dời.
 * Còn lại (đổi cả hai) = dời cả tour. `shift` = người dùng chọn trong hộp thoại.
 */
export function shiftDelta(was: TripDates, next: TripDates, shift?: boolean): number {
  const delta = diffDays(was.startDate, next.startDate);
  return (shift ?? next.endDate !== was.endDate) ? delta : 0;
}

export function planTripChange(b: TripBasis & Pick<Booking, "opsStatus" | "acceptedQuoteId" | "cutOffDate">, next: TripBasis, rows: TripRows, shift?: boolean): TripPlan {
  const arrival = diffDays(b.startDate, next.startDate);
  const delta = shiftDelta(b, next, shift);
  const datesChanged = arrival !== 0 || b.endDate !== next.endDate;
  const paxChanged = pax(b) !== pax(next) || b.adults !== next.adults;
  const sentToOps = b.opsStatus !== "NOT_SENT";
  const moves = (x: Dated) => delta !== 0 && movesWithTour(x, b, next);
  const plan: TripPlan = { services: [], items: [], assignments: [], quotes: [], invoices: [], impact: undefined as never };

  // Dịch vụ ở phiếu điều tour. Chưa gửi điều hành thì phiếu còn ẩn: số lượng theo khách đổi thẳng, gửi rồi thì đi qua Booking form
  let moved = 0;
  const again = new Set<string>();
  const outside: string[] = [];
  const repriced: TripImpact["repriced"] = [];
  const locked = new Set([...rows.paidServices, ...rows.requestedServices]);
  for (const s of rows.services) {
    // Cần huỷ với NCC: chỗ đang giữ là của ngày cũ, dời đi thì điều hành huỷ nhầm ngày
    if (s.pendingAction === "CANCEL") continue;
    const patch: Record<string, unknown> = {};
    if (moves(s)) {
      Object.assign(patch, shiftDates(s as unknown as Record<string, unknown>, ["date", "checkOut", "holdUntil", "depositDue"], delta));
      if (s.status !== "CANCELLED") moved++;
      if (sentToOps && !s.selfBooked && needsReconfirm(s)) {
        patch.status = "PENDING";
        patch.confirmedAt = null;
        patch.supplierNote = `Dời ngày ${signed(delta)} ngày, cần xác nhận lại${s.bookingRef ? ` (mã cũ ${s.bookingRef})` : ""}`;
        again.add(s.id);
      }
      const price = s.status !== "CANCELLED" && !locked.has(s.id) ? rows.priceAt?.(s, patch, pax(next)) : undefined;
      if (price !== undefined) {
        patch.unitPrice = price;
        repriced.push({ name: s.description, from: Number(s.unitPrice), to: price });
      }
      // Thay đổi đang chờ xử lý với NCC (Cần đổi) cũng theo ngày mới — không thì bấm "Đã đổi" kéo dòng về ngày cũ
      if (s.pendingDetail) patch.pendingDetail = { ...s.pendingDetail, ...shiftDates(s.pendingDetail as Record<string, unknown>, ["date", "checkOut"], delta) };
    }
    const q = paxChanged && !sentToOps && s.status !== "CANCELLED" ? paxQuantity(s, b, next) : undefined;
    if (q) patch.quantity = q;
    if (Object.keys(patch).length) plan.services.push({ id: s.id, patch });
    if (datesChanged && outOfTour({ ...s, ...(patch as Partial<OpsService>) }, next)) outside.push(s.description);
  }

  // Booking form: nháp + bản đã gửi gần nhất (mốc so sánh cho lần gửi sau) dời cùng nhau, nên dời ngày không sinh "thay đổi chưa gửi"
  let itemsMoved = 0, quantities = 0;
  for (const x of rows.items) {
    const patch: Record<string, unknown> = moves(x) ? shiftDates(x as unknown as Record<string, unknown>, ["date", "checkOut"], delta) : {};
    if (Object.keys(patch).length) itemsMoved++;
    const q = paxChanged && !x.removed ? paxQuantity(x, b, next) : undefined;
    if (q) { patch.quantity = q; quantities++; }
    if (Object.keys(patch).length) plan.items.push({ id: x.id, patch });
    if (!sentToOps && !rows.services.length && datesChanged && !x.removed && outOfTour({ ...x, ...patch }, next)) outside.push(x.description);
  }
  if (rows.sent && delta) plan.sent = rows.sent.map((x) => (moves(x) ? { ...x, ...shiftDates(x as unknown as Record<string, unknown>, ["date", "checkOut"], delta) } : x));

  const clashes: string[] = [];
  for (const a of rows.assignments) {
    const span = { dateFrom: addDays(a.dateFrom, delta), dateTo: addDays(a.dateTo, delta) };
    if (delta) plan.assignments.push({ id: a.id, patch: span });
    if (!datesChanged) continue;
    const hit = delta ? rows.busy.find((x) => x.resourceId === a.resourceId && x.dateFrom <= span.dateTo && span.dateFrom <= x.dateTo) : undefined;
    if (hit) clashes.push(`${a.name} (${hit.booking})`);
    if (span.dateFrom < next.startDate || span.dateTo > next.endDate) outside.push(`phân công ${a.name}`);
  }

  // Chương trình: bản chính luôn theo ngày booking; bản nháp chỉ khi đang đúng ngày cũ (khác nghĩa là sales cố ý thử ngày khác)
  const main = b.acceptedQuoteId ? rows.quotes.find((q) => q.id === b.acceptedQuoteId) : undefined;
  if (delta) for (const q of rows.quotes) {
    const isMain = q === main;
    if (!isMain && (q.status !== "DRAFT" || q.startDate !== b.startDate)) continue;
    if (q.startDate === next.startDate) continue;
    plan.quotes.push({ id: q.id, patch: { startDate: next.startDate, reconfirm: isMain && !!q.customerConfirmedAt, draft: q.status === "DRAFT" } });
  }

  // Invoice: hạn trả đúng ngày đến cũ, hoặc rơi sau ngày đến mới, thì theo ngày đến mới
  let installments = 0;
  const invoicesSynced: string[] = [], invoicesOff: string[] = [];
  const active = rows.invoices.filter((x) => x.status !== "VOID");
  const priceSame = b.landTourVN === next.landTourVN && b.landTourIntl === next.landTourIntl && b.airfare === next.airfare && (b.currency ?? "VND") === (next.currency ?? "VND") && Number(b.fxRate ?? 1) === Number(next.fxRate ?? 1);
  for (const inv of active) {
    const patch: Partial<Pick<CustomerInvoice, "lines" | "fxRate" | "installments">> = {};
    if (arrival) {
      const list = inv.installments.map((i) => (i.dueDate && (i.dueDate === b.startDate || (i.dueDate < b.startDate && i.dueDate > next.startDate)) ? { ...i, dueDate: next.startDate } : i));
      const n = list.filter((x, i) => x !== inv.installments[i]).length;
      if (n) { patch.installments = list; installments += n; }
    }
    if (!priceSame || paxChanged || datesChanged) {
      const auto = active.length === 1 && inv.status === "DRAFT" && !inv.versions?.length && !rows.hasMoney && invoiceFollowsBooking(inv, b, rows.split);
      const lines = linesFromBooking(inv, next, rows.nextSplit ?? rows.split);
      if (auto) {
        if (!sameInvoiceLines(lines, inv.lines)) {
          patch.lines = lines;
          patch.fxRate = invoiceRate(inv, next);
          invoicesSynced.push(inv.invoiceNo);
        }
      } else if (!priceSame || paxChanged) invoicesOff.push(inv.invoiceNo);
    }
    if (Object.keys(patch).length) plan.invoices.push({ id: inv.id, patch });
  }

  if (arrival && b.cutOffDate) plan.cutOffDate = addDays(b.cutOffDate, arrival);

  const live = rows.services.length ? rows.services.filter((s) => s.status !== "CANCELLED") : rows.items.filter((x) => !x.removed);
  plan.impact = {
    delta, datesChanged,
    askShift: arrival !== 0 && (rows.services.some((s) => s.date) || rows.items.some((x) => x.date) || rows.assignments.length > 0 || !!main),
    moved: Math.max(moved, sentToOps ? 0 : itemsMoved), reconfirm: again.size, outside,
    paid: rows.paidServices.filter((id) => again.has(id)).length, requested: rows.requestedServices.filter((id) => again.has(id)).length,
    repriced, assignments: plan.assignments.length, clashes,
    quotes: rows.quotes.filter((q) => plan.quotes.some((p) => p.id === q.id)).map((q) => q.revision).sort((a, c) => a - c),
    reconfirmProgram: main && plan.quotes.some((p) => p.patch.reconfirm) ? main.revision : undefined,
    ...(paxChanged ? { paxFrom: pax(b), paxTo: pax(next) } : {}),
    quantities: Math.max(quantities, sentToOps ? 0 : plan.services.filter((s) => "quantity" in s.patch).length), quantitiesUnsent: sentToOps,
    hotels: paxChanged ? live.filter((s) => s.category === "HOTEL").length : 0,
    vehicles: paxChanged ? live.filter((s) => s.category === "TRANSPORT").length : 0,
    programPax: paxChanged && main && pax(main) !== pax(next) ? { revision: main.revision, pax: pax(main) } : undefined,
    samePrice: paxChanged && priceSame && next.landTourVN + next.landTourIntl + next.airfare > 0,
    invoicesSynced, invoicesOff, installments, cutOffDate: plan.cutOffDate,
    flights: datesChanged ? rows.flights.filter((f) => (f.direction === "ARRIVAL" ? f.arrDate !== next.startDate : f.direction === "DEPARTURE" ? f.depDate !== next.endDate : f.depDate < next.startDate || f.arrDate > next.endDate)).map((f) => f.flightNo) : [],
  };
  return plan;
}

const vnd = (n: number) => Math.round(n).toLocaleString("vi-VN");
const signed = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;
const some = (xs: string[], max = 3) => `${xs.slice(0, max).join(", ")}${xs.length > max ? "…" : ""}`;

export interface ImpactLine { text: string; warn?: boolean; /** Việc của sales (giá, invoice) — không đưa vào tin báo điều hành */ sales?: boolean }

/** Câu báo hậu quả: dùng chung cho hộp thoại (trước khi lưu), thông báo sau khi lưu và tin báo điều hành / sales */
export function impactText(i: TripImpact): ImpactLine[] {
  const out: ImpactLine[] = [];
  const add = (on: unknown, text: string, warn?: boolean, sales?: boolean) => { if (on) out.push({ text, warn, sales }); };
  add(i.moved, `Dời ${i.moved} dịch vụ ${signed(i.delta)} ngày`);
  add(i.reconfirm, `${i.reconfirm} dịch vụ đã gửi / đã đặt về Chưa đặt, phải xác nhận lại với NCC`, true);
  add(i.paid, `${i.paid} dịch vụ đã trả tiền, hỏi NCC chuyển sang ngày mới hay hoàn`, true);
  add(i.requested, `${i.requested} dịch vụ đang chờ Kế toán chi, rút đề nghị nếu NCC không nhận ngày mới`, true);
  add(i.repriced.length, `Giá theo ngày mới: ${some(i.repriced.map((x) => `${x.name} ${vnd(x.from)} → ${vnd(x.to)}`))}`, true);
  add(i.outside.length, `${i.outside.length} mục nằm ngoài ngày tour: ${some(i.outside)}`, true);
  add(i.assignments, `Dời ${i.assignments} phân công guide / tài xế`);
  add(i.clashes.length, `Trùng lịch: ${some(i.clashes)}`, true);
  add(i.flights.length, `Chuyến bay chưa khớp ngày mới: ${some(i.flights)}`, true);
  add(i.quotes.length, `Chương trình ${i.quotes.map((x) => `RV${x}`).join(", ")} sang ngày mới, giá giữ nguyên`);
  add(i.reconfirmProgram, `Khách đã xác nhận RV${i.reconfirmProgram} theo ngày cũ, link sẽ hỏi khách xác nhận lại`, true, true);
  add(i.quantities, `${i.quantities} dịch vụ tính theo khách đổi số lượng${i.quantitiesUnsent ? ", bấm Gửi cập nhật ở Booking form để điều hành nhận" : ""}`, i.quantitiesUnsent, true);
  add(i.hotels || i.vehicles, `Kiểm lại ${[i.hotels && `số phòng (${i.hotels} khách sạn)`, i.vehicles && `loại xe (${i.vehicles} dòng)`].filter(Boolean).join(", ")}`, true);
  add(i.programPax, `RV${i.programPax?.revision} vẫn tính cho ${i.programPax?.pax} khách`, true);
  add(i.samePrice, "Giá bán giữ nguyên, kiểm lại theo số khách mới", true, true);
  add(i.invoicesSynced.length, `Invoice nháp ${i.invoicesSynced.join(", ")} tính lại theo booking`, false, true);
  add(i.invoicesOff.length, `Invoice ${i.invoicesOff.join(", ")} giữ nguyên, kiểm lại số tiền`, true, true);
  add(i.installments, `${i.installments} đợt thanh toán lấy hạn theo ngày đến mới`, false, true);
  add(i.cutOffDate, `Cut-off sang ${fmtDate(i.cutOffDate)}`);
  return out;
}

/** Hậu quả chưa báo ở hộp thoại (`told` = các dòng đã hiện trước lúc bấm Lưu): lưu xong chỉ nhắc phần này, không đọc lại cả danh sách */
export const untold = (lines: ImpactLine[], told: unknown): string[] => {
  const seen = new Set(typeof told === "string" ? told.split(/\r?\n/) : []);
  return lines.filter((x) => !seen.has(x.text)).map((x) => x.text);
};

/** Chương trình chính lệch booking (ngày đến, số ngày, số khách) — trống = khớp */
export function programMismatch(q: Pick<Quote, "startDate" | "adults" | "children" | "childPct" | "childAirPct" | "itinerarySource">, programDays: number, b: TripDates & Pax): { program: string; booking: string } | undefined {
  const days = diffDays(b.startDate, b.endDate) + 1;
  // Bản chưa ghi ngày đến lấy theo booking; chương trình là link ngoài thì app không biết số ngày
  const offDate = !!q.startDate && q.startDate !== b.startDate;
  const offDays = q.itinerarySource !== "LINK" && programDays > 0 && programDays !== days;
  // Trẻ em trả giá riêng: cùng tổng số khách mà khác cách chia thì giá cũng khác
  const split = pax(q) === pax(b) && q.children !== b.children && childPricedApart(q);
  const offPax = split || pax(q) !== pax(b);
  if (!offDate && !offDays && !offPax) return undefined;
  const say = (start: string | undefined, n: number, p: Pax) => [offDate && `từ ${fmtDate(start)}`, offDays && `${n} ngày`, offPax && (split ? partyText({ adults: p.adults, children: p.children }) : `${pax(p)} khách`)].filter(Boolean).join(", ");
  return { program: say(q.startDate, programDays, q), booking: say(b.startDate, days, b) };
}

/**
 * Ngày 1 của chương trình chính trên lịch: thường là ngày đến; khách đến sớm / muộn mà giữ dịch vụ thì vẫn là ngày của chương trình.
 * Lệch hẳn khỏi tour (đặt nhầm bản) → coi như theo ngày đến.
 */
export function programStart(q: Pick<Quote, "startDate"> | undefined, b: TripDates): ISODate {
  return q?.startDate && Math.abs(diffDays(b.startDate, q.startDate)) <= diffDays(b.startDate, b.endDate) ? q.startDate : b.startDate;
}
