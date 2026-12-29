/**
 * Thêm nhiều case GIẢ cho bản demo / chạy local (tên khách, nhân viên hư cấu; ngày tương đối so với hôm nay):
 * request ở mọi trạng thái, booking ở mọi chặng (chưa cọc → đang đi → kết thúc còn nợ → chốt tour → huỷ / import cũ),
 * thanh toán USD / VND, trả NCC (một phần / đủ / trả gộp), sổ guide, thu chi công ty, khoá sổ — rải nhiều tháng
 * để báo cáo, hoa hồng & KPI có số. Booking mẫu Emma (seed.ts) giữ nguyên, đứng đầu danh sách.
 */
import type { Channel } from "../domain/channel";
import { PRODUCT_TO_SERVICE, catalogCost, type Product, type Region } from "../domain/catalog";
import { buildTourCode, nextBookingNo, salesTag } from "../domain/code";
import { phoneKey } from "../domain/customer";
import { addDays } from "../domain/dates";
import { defaultInstallments, defaultInvoiceLines, invoiceNumber, invoiceTotals, feeLine, resolvedAdjustments, type CustomerInvoice, type Installment } from "../domain/invoice";
import { quoteTotals, singleSupplementCost, singleSupplementSell, type Quote, type QuoteLine } from "../domain/quote";
import { costRooms } from "../domain/quote-auto";
import { IMPORT_COST_DESCRIPTION } from "../domain/suppliers";
import type { Booking, BookingStatus, ID, ISODate, Lead, OpsService, OpsStatus, Payment, ServiceStatus, User } from "../domain/types";
import type { FinAccount, FinTxn } from "../domain/finance/types";
import { retiredEmail } from "../domain/account-handover";
import { bookingCommission } from "../domain/commission";
import { bookingFinance } from "../domain/finance";
import { closeSnapshotOf, commissionSnapshotOf } from "../domain/finance/settle";
import { bookingExtras } from "../domain/finance/txn";
import { tetDay } from "../domain/tet";
import { demoItinerary } from "./seed-quotes";
import { DEMO_USERS } from "./seed-users";
import type { DB } from "./seed";

/** Invoice thêm khoản giảm trừ sau khi đã gửi khách (seed.ts) */
export const EDITED_INVOICE_CUSTOMER = "Ms. Sophie Dubois";
/** Booking có bản Booking form v2 (seed-latest.ts) */
export const FORM_V2_CUSTOMER = "Mr. Pieter de Vries";
/** Thêm 1 khách sau khi đã gửi điều hành (seed-latest) */
export const PAX_CHANGE_CUSTOMER = "Mr. David Cohen";

type Ctx = { id: (p: string) => string; today: ISODate; adminId: ID };

/** Dịch vụ trong lịch trình mẫu: tên sản phẩm (đầu tên), ngày thứ mấy, số đêm (phòng) */
type Step = { n: string; day: number; nights?: number; region?: Region };
const NORTH_4: Step[] = [
  { n: "Đón sân bay Nội Bài", day: 1 }, { n: "Khách sạn Hoa Sen Hà Nội", day: 1, nights: 2 }, { n: "Tour ghép Ninh Bình", day: 2 },
  { n: "Hà Nội – Hạ Long 1 chiều", day: 3 }, { n: "Du thuyền Ngọc Trai", day: 3, nights: 1 }, { n: "Tiễn sân bay Nội Bài", day: 4 },
];
const NORTH_7: Step[] = [
  { n: "Đón sân bay Nội Bài", day: 1 }, { n: "Khách sạn Hoa Sen Hà Nội", day: 1, nights: 2 }, { n: "Hà Nội city tour cả ngày", day: 2 },
  { n: "Guide tiếng Anh cả ngày", day: 2, region: "NORTH" }, { n: "Hà Nội – Sapa 1 chiều", day: 3 }, { n: "Mây Núi Sapa Lodge", day: 3, nights: 2 },
  { n: "Vé cáp treo Fansipan", day: 4 }, { n: "Hà Nội – Sapa 1 chiều", day: 5 }, { n: "Hà Nội – Hạ Long 1 chiều", day: 6 },
  { n: "Du thuyền Ngọc Trai", day: 6, nights: 1 }, { n: "Tiễn sân bay Nội Bài", day: 7 },
];
const CENTRAL_5: Step[] = [
  { n: "Đà Nẵng – Hội An 1 chiều", day: 1 }, { n: "Hội An Riverside Retreat", day: 1, nights: 4 }, { n: "Guide tiếng Anh cả ngày", day: 2, region: "CENTRAL" },
  { n: "Vé tham quan phố cổ Hội An", day: 2 }, { n: "Đà Nẵng – Huế qua đèo Hải Vân", day: 3 }, { n: "Đà Nẵng – Hội An 1 chiều", day: 5 },
];

interface TripSpec {
  name: string;
  nationality: string;
  phone: string;
  email?: string;
  sales: User;
  support?: User;
  ops?: User;
  source: string;
  /** Ngày so với hôm nay */
  received: number;
  closed: number;
  start: number;
  adults: number;
  children?: number;
  plan: Step[];
  /** Lãi mong muốn trên giá bán land tour (0.2 = 20%) */
  margin: number;
  status: BookingStatus;
  opsStatus: OpsStatus;
  /** Trạng thái dịch vụ theo thứ tự trong lịch trình; thiếu = BOOKED */
  svcStatus?: ServiceStatus[];
  note?: string;
  airfare?: number;
}

export function seedCases(db: DB, { id, today, adminId }: Ctx) {
  const U = DEMO_USERS;
  db.users.push(...Object.values(U).map((u) => ({ ...u })));
  const T = (n: number) => addDays(today, n);
  const at = (d: string, hm = "09:00") => `${d}T${hm}:00.000Z`;
  const rate = db.settings.usdRate;
  const guides = db.resources.filter((r) => r.kind === "GUIDE");
  const drivers = db.resources.filter((r) => r.kind === "DRIVER");
  // Thêm guide / tài xế miền Trung
  db.resources.push(
    { id: id("res"), kind: "GUIDE", name: "Lê Thị Thu", phone: "0900 111 003", region: "CENTRAL", languages: "English", dailyRate: 750_000, active: true },
    { id: id("res"), kind: "DRIVER", name: "Hồ Văn Sơn", phone: "0900 222 003", region: "CENTRAL", vehicle: "Ford Transit 16 chỗ", active: true },
    { id: id("res"), kind: "GUIDE", name: "Phan Minh Đức", phone: "0900 111 004", region: "NORTH", languages: "English, Spanish", dailyRate: 850_000, active: false },
  );
  const centralGuide = db.resources.find((r) => r.name === "Lê Thị Thu")!;
  const centralDriver = db.resources.find((r) => r.name === "Hồ Văn Sơn")!;

  // Tháng tương đối: ngày `day` của tháng cách tháng này `back` tháng
  const [ty, tm] = today.split("-").map(Number);
  const monthDay = (back: number, day: number) => {
    const dt = new Date(Date.UTC(ty, tm - 1 - back, day));
    return dt.toISOString().slice(0, 10);
  };
  const off = (d: ISODate) => Math.round((Date.parse(d) - Date.parse(today)) / 86_400_000);

  const findProd = (name: string, region?: Region, pax = 2): Product | undefined => {
    const all = db.products.filter((p) => p.name.startsWith(name) && (!region || p.region === region));
    if (all.length <= 1) return all[0];
    return all.find((p) => p.vehicle === (pax > 6 ? "16 chỗ" : "7 chỗ")) ?? all[0];
  };
  const supplierOf = (p: Product) => {
    if (p.supplierId) return db.suppliers.find((s) => s.id === p.supplierId);
    const sp = db.supplierProducts.find((x) => x.productId === p.id && x.preferred);
    return sp ? db.suppliers.find((s) => s.id === sp.supplierId) : undefined;
  };
  const qtyFor = (p: Product, pax: number, nights = 1) => {
    if (p.unit === "ROOM_NIGHT") return Math.ceil(pax / 2) * nights;
    if (p.unit === "VEHICLE_TRIP") return pax > 16 ? 2 : 1;
    if (p.unit === "DAY") return 1;
    return pax;
  };

  // ---------- Khách + request + booking + dịch vụ ----------
  const mkCustomer = (s: { name: string; phone?: string; email?: string; nationality?: string }) => {
    const c = { id: id("cus"), name: s.name, phone: s.phone, phoneKey: s.phone ? phoneKey(s.phone) : undefined, email: s.email, nationality: s.nationality };
    db.customers.push(c);
    return c;
  };

  const mkTrip = (s: TripSpec) => {
    const pax = s.adults + (s.children ?? 0);
    const start = T(s.start);
    const days = Math.max(...s.plan.map((x) => x.day));
    const end = addDays(start, days - 1);
    const customer = mkCustomer(s);
    const code = buildTourCode({ start, tag: salesTag(s.sales), name: s.name, days, pax });
    const lead: Lead = {
      id: id("req"), code, salesId: s.sales.id, customerId: customer.id, customerName: s.name, phone: s.phone, email: s.email, nationality: s.nationality,
      travelStart: start, receivedAt: T(s.received), pax, days, source: s.source, status: "WON", quoteSentAt: T(s.received + 1), legacySource: "2026",
      customerNotes: s.note,
    };
    db.requests.push(lead);
    db.followUps.push(
      { id: id("fu"), requestId: lead.id, date: T(s.received + 1), feedback: "Gửi báo giá đầu tiên", byId: s.sales.id },
      { id: id("fu"), requestId: lead.id, date: T(s.closed), feedback: "Khách đồng ý, chốt booking", byId: s.sales.id },
    );
    const services: OpsService[] = s.plan.map((step, k) => {
      const p = findProd(step.n, step.region, pax)!;
      const sup = supplierOf(p);
      const d = addDays(start, step.day - 1);
      const cost = catalogCost(db.productPrices.filter((x) => x.productId === p.id), p.unit, d, { usdRate: rate, pax, nights: step.nights }) ?? 0;
      const status = s.svcStatus?.[k] ?? "BOOKED";
      return {
        id: id("svc"), bookingId: "", category: PRODUCT_TO_SERVICE[p.category], region: p.region === "CENTRAL" ? "Đà Nẵng" : "Hà Nội",
        supplierId: sup?.id, supplierName: sup?.name ?? p.name, description: p.vehicle ? `${p.name} · ${p.vehicle}` : p.name, date: d,
        checkOut: step.nights ? addDays(d, step.nights) : undefined, unitPrice: cost, quantity: qtyFor(p, pax, step.nights), status,
        bookingRef: code.split("-").slice(0, 3).join("-"), productId: p.id,
        confirmedAt: status === "BOOKED" ? at(T(Math.min(s.closed + 3, 0))) : undefined,
      };
    });
    const cost = services.filter((x) => x.status !== "CANCELLED").reduce((t, x) => t + x.unitPrice * x.quantity, 0);
    const landTourVN = Math.round(cost / (1 - s.margin) / 10_000) * 10_000;
    const b: Booking = {
      id: id("bkg"), bookingNo: nextBookingNo(db.bookings.map((x) => x.bookingNo), start), code, requestId: lead.id, salesId: s.sales.id, supportSalesId: s.support?.id, customerName: s.name, phone: s.phone, email: s.email,
      nationality: s.nationality, adults: s.adults, children: s.children ?? 0, closedAt: T(s.closed), startDate: start, endDate: end, status: s.status,
      landTourVN, landTourIntl: 0, airfare: s.airfare ?? 0, note: s.note, opsStatus: s.opsStatus,
      sentToOpsAt: s.opsStatus !== "NOT_SENT" ? T(s.closed + 1) : undefined, opsOwnerId: s.opsStatus !== "NOT_SENT" ? s.ops?.id : undefined,
      opsCompletedAt: s.opsStatus === "COMPLETED" ? addDays(end, 2) : undefined, opsCompletedById: s.opsStatus === "COMPLETED" ? s.ops?.id : undefined,
      bkkStatus: "Booking", cutOffDate: addDays(start, -7),
    };
    for (const x of services) x.bookingId = b.id;
    db.bookings.push(b);
    db.services.push(...services);
    lead.bookingId = b.id;
    if (b.sentToOpsAt) {
      db.opsLogs.push({ id: id("log"), bookingId: b.id, date: b.sentToOpsAt, content: `Sales gửi điều hành (${s.sales.name}) · phụ trách: ${s.ops?.name ?? "—"}`, byId: s.sales.id });
    }
    // Đoàn khách: tên giả theo họ khách
    const family = s.name.replace(/^(Mr|Ms|Mrs|Dr)\.?\s+/i, "").split(" ").at(-1)!.toUpperCase();
    for (let i = 0; i < Math.min(pax, 6); i++) {
      db.travellers.push({ id: id("tr"), bookingId: b.id, name: `${family} ${["ALEX", "SAM", "JORDAN", "CHRIS", "TAYLOR", "ROBIN"][i]}`, sex: i % 2 ? "M" : "F", nationality: s.nationality, room: `R${Math.floor(i / 2) + 1} ${i < 2 ? "DBL" : "TWN"}`, visaStatus: "EVISA_SELF" });
    }
    return { lead, b, services, customer, pax };
  };

  // ---------- Invoice + thanh toán + trả NCC ----------
  let tokenNo = 0;
  const token = () => `SeedInvoice${String(++tokenNo).padStart(2, "0")}abcdefgh234`;
  const mkInvoice = (b: Booking, issued: ISODate, o: { currency?: "USD" | "VND"; sent?: boolean; installments?: Installment[]; no?: number; by?: ID; /** Khách trả bằng OnePay: có dòng phí thanh toán */ onepay?: boolean } = {}) => {
    const cur = o.currency ?? "USD";
    const inv: CustomerInvoice = {
      id: id("inv"), bookingId: b.id, invoiceNo: invoiceNumber(b.bookingNo, o.no ?? 1), issuedDate: issued, currency: cur, fxRate: rate,
      lines: defaultInvoiceLines(b, rate, cur), depositLandPct: 30, depositOtherPct: 100, installments: o.installments ?? defaultInstallments(issued, b.startDate),
      adjustments: o.onepay ? [feeLine(db.settings.paymentFees, "OnePay")!] : [], docMode: "INVOICE", versions: [], status: o.sent === false ? "DRAFT" : "SENT", token: token(),
      sentAt: o.sent === false ? undefined : at(issued, "04:00"), viewCount: o.sent === false ? 0 : 1, createdById: o.by ?? b.salesId,
      firstViewedAt: o.sent === false ? undefined : at(issued, "10:00"), lastViewedAt: o.sent === false ? undefined : at(issued, "10:00"),
    };
    db.customerInvoices.push(inv);
    const t = invoiceTotals(inv);
    inv.adjustments = resolvedAdjustments(inv, t);
    return { inv, deposit: t.totalDeposit, remaining: t.totalRemaining };
  };
  // Quỹ mẫu (module Tài chính) — tên trùng với "tài khoản" ghi ở các khoản thu / trả dưới đây
  const FUNDS: [string, FinAccount["kind"], FinAccount["currency"], number, string[]][] = [
    ["TK công ty VND", "BANK", "VND", 900_000_000, ["Bank Transfer (cty)"]], ["TK công ty USD", "BANK", "USD", 2_000, ["Bank Transfer (cty)"]], ["Wise", "BANK", "USD", 0, ["Wise"]],
    ["OnePay", "GATEWAY", "VND", 0, ["OnePay"]], ["9Pay", "GATEWAY", "VND", 0, ["9pay"]], ["Tiền mặt", "CASH", "VND", 20_000_000, ["Tiền mặt"]],
  ];
  const fundId = new Map<string, ID>();
  FUNDS.forEach(([name, kind, currency, openingBalance, methods], i) => {
    const f: FinAccount = { id: id("fund"), name, kind, currency, openingBalance, methods, openingDate: T(-200), active: true, sort: (i + 1) * 10, holder: kind === "CASH" ? "Kế toán" : "Công ty" };
    db.finAccounts.push(f);
    fundId.set(name, f.id);
  });
  const pay = (b: Booking, p: Omit<Payment, "id" | "bookingId" | "amount"> & { amount?: number }) => {
    const amount = p.amount ?? Math.round((p.originalAmount ?? 0) * (p.fxRate ?? rate));
    const row: Payment = { id: id("pay"), bookingId: b.id, ...p, amount };
    db.payments.push(row);
    return row;
  };
  const usd = (b: Booking, invoiceId: ID, date: ISODate, amountUsd: number, kind: Payment["kind"], method: string, account: string, extra: Partial<Payment> = {}) =>
    pay(b, { invoiceId, date, currency: "USD", originalAmount: amountUsd, fxRate: rate, kind, method, accountId: fundId.get(account), ...extra });
  const paySupplier = (svcs: OpsService[], date: ISODate, account: string, share = 1, extra: { note?: string; batchId?: ID; createdById?: ID } = {}) => {
    for (const s of svcs) {
      db.supplierPayments.push({ id: id("sp"), opsServiceId: s.id, date, amount: Math.round(s.unitPrice * s.quantity * share), method: "Chuyển khoản", accountId: fundId.get(account), ...extra });
    }
  };
  const assign = (b: Booking, ...resourceIds: ID[]) => {
    for (const r of resourceIds) db.assignments.push({ id: id("asg"), resourceId: r, bookingId: b.id, dateFrom: b.startDate, dateTo: b.endDate });
  };

  // =====================================================================
  // B. Request chưa chốt (pipeline sales)
  // =====================================================================
  const req = (o: Partial<Lead> & Pick<Lead, "customerName" | "status" | "receivedAt">, c?: { phone?: string; email?: string; nationality?: string }) => {
    const cus = c?.phone || c?.email ? mkCustomer({ name: o.customerName, ...c }) : undefined;
    const r: Lead = { id: id("req"), legacySource: "2026", customerId: cus?.id, phone: c?.phone, email: c?.email, nationality: c?.nationality, ...o };
    db.requests.push(r);
    return r;
  };
  // B1. Mới vào, chưa gán sales
  req({ customerName: "Mr. Oliver Bennett", status: "NEW", receivedAt: T(0), source: "FB Ads", pax: 2, days: 10, travelDateText: "March next year", customerNotes: "Honeymoon, likes beaches and food tours" }, { phone: "+44 7700 900456", nationality: "United Kingdom" });
  req({ customerName: "Ms. Chloe Martin", status: "NEW", receivedAt: T(-1), source: "Website", pax: 4, paxMax: 6, days: 8, customerNotes: "Family with 2 teens, maybe grandparents too, North + Central" }, { email: "chloe.martin@example.com", nationality: "France" });
  // B2. Đã liên hệ, hẹn gọi lại
  const b2 = req({ customerName: "Mr. Daniel Weber", status: "CONTACTED", salesId: U.sales2.id, receivedAt: T(-2), source: "Whatsapp", pax: 3, days: 6, travelStart: T(75), nextFollowUpAt: T(1) }, { phone: "+49 151 2345 6789", nationality: "Germany" });
  db.followUps.push({ id: id("fu"), requestId: b2.id, date: T(-1), feedback: "Gọi WhatsApp, khách muốn thêm 1 ngày Sapa — hẹn gửi lịch trình", byId: U.sales2.id });
  // B3. Follow-up quá hạn (đã gửi báo giá, khách chưa trả lời)
  const b3 = req({ customerName: "Mrs. Sarah Johnson", status: "FOLLOW_UP", salesId: U.sales3.id, receivedAt: T(-15), quoteSentAt: T(-12), source: "Tripadvisor", pax: 2, days: 4, travelStart: T(40), nextFollowUpAt: T(-3) }, { email: "sarah.johnson@example.com", nationality: "United States" });
  db.followUps.push(
    { id: id("fu"), requestId: b3.id, date: T(-12), feedback: "Gửi báo giá RV1", byId: U.sales3.id },
    { id: id("fu"), requestId: b3.id, date: T(-9), feedback: "Khách xin giảm giá, đang cân nhắc", byId: U.sales3.id, channel: "EMAIL" },
    { id: id("fu"), requestId: b3.id, date: T(-6), feedback: "", byId: U.sales3.id, channel: "EMAIL" },
    { id: id("fu"), requestId: b3.id, date: T(-3), feedback: "Không trả lời", noReply: true, byId: U.sales3.id, channel: "EMAIL" },
  );
  const mkCatalogQuote = (r: Lead, rev: number, extra: Partial<Quote>) => {
    const it = demoItinerary(db, r.travelStart ?? T(30), extra.adults ? { adults: extra.adults, children: extra.children ?? 0, childPct: extra.childPct, foc: extra.foc } : r.pax ?? 2);
    const qid = id("quo");
    const t = quoteTotals(it.head, it.lines);
    const q: Quote = {
      id: qid, requestId: r.id, revision: rev, status: "SENT", title: "4D Hanoi – Ninh Binh – Lan Ha Bay", startDate: r.travelStart, ...it.head,
      totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd,
      createdById: r.salesId, createdAt: at(r.quoteSentAt ?? r.receivedAt), updatedAt: at(r.quoteSentAt ?? r.receivedAt), sentAt: at(r.quoteSentAt ?? r.receivedAt), validUntil: T(14), ...extra,
    };
    db.quotes.push(q);
    db.quoteDays.push(...it.days.map((d) => ({ ...d, id: id("qd"), quoteId: qid })));
    db.quoteLines.push(...it.lines.map((l) => ({ ...l, id: id("ql"), quoteId: qid }) as QuoteLine));
    return q;
  };
  mkCatalogQuote(b3, 1, { viewCount: 0 });
  // B4. Đã báo giá, khách đang xem link
  const b4 = req({ customerName: "Mr. Lucas Silva", status: "QUOTED", salesId: U.sales2.id, receivedAt: T(-6), quoteSentAt: T(-4), source: "Fanpage", pax: 2, days: 4, travelStart: T(50), nextFollowUpAt: T(2), priority: true }, { phone: "+55 11 98765 4321", nationality: "Brazil" });
  mkCatalogQuote(b4, 1, { viewCount: 4, firstViewedAt: at(T(-4), "13:00"), lastViewedAt: at(T(-1), "15:20") });
  db.seedNotifications!.push({ id: id("ntf"), userId: U.sales2.id, kind: "QUOTE_VIEWED", requestId: b4.id, createdAt: at(T(-1), "15:20") });
  // B4b. Gia đình có trẻ em (giá 50%, ngủ chung) + em bé miễn phí, kèm giá cỡ nhóm. B4c. Đoàn 16 có 1 trưởng đoàn miễn phí
  const b4b = req({ customerName: "Mrs. Hannah Fischer", status: "QUOTED", salesId: U.sales3.id, receivedAt: T(-5), quoteSentAt: T(-3), source: "Website", pax: 4, days: 4, travelStart: T(56), nextFollowUpAt: T(2), customerNotes: "Kids are 7 and 2 years old" }, { email: "hannah.fischer@example.com", nationality: "Austria" });
  {
    const q = mkCatalogQuote(b4b, 1, { adults: 2, children: 1, infants: 1, childPct: 50, viewCount: 1, firstViewedAt: at(T(-2), "09:10"), lastViewedAt: at(T(-2), "09:10") });
    q.paxTiers = [{ pax: 6, price: Math.round(q.pricePerPaxUsd * 0.8), auto: false }];
  }
  const b4c = req({ customerName: "Ms. Linda Park (group)", status: "QUOTED", salesId: U.sales2.id, receivedAt: T(-8), quoteSentAt: T(-6), source: "B2B", pax: 16, days: 4, travelStart: T(80), nextFollowUpAt: T(3), customerNotes: "15 students + 1 leader free of charge" }, { email: "linda.park@example.com", nationality: "South Korea" });
  mkCatalogQuote(b4c, 1, { adults: 16, children: 0, foc: 1, viewCount: 0 });
  // B5. Báo giá giá tay (USD), nhiều dòng — bản cũ: request không tạo bản giá tay mới nữa, bản đã có vẫn xem / chốt được
  const b5 = req({ customerName: "Ms. Aisha Khan", status: "QUOTED", salesId: U.salesManager.id, receivedAt: T(-9), quoteSentAt: T(-7), source: "Email", pax: 4, days: 4, travelStart: T(65), nextFollowUpAt: T(3) }, { email: "aisha.khan@example.com", nationality: "India" });
  {
    const q = mkCatalogQuote(b5, 1, { pricingMode: "MANUAL", currency: "USD", viewCount: 2, lastViewedAt: at(T(-5)) });
    db.quoteLines = db.quoteLines.filter((l) => l.quoteId !== q.id);
    q.priceLines = [
      { category: "LAND_VN", label: "Land tour package — 4 pax sharing", price: 545, per: "PAX", quantity: 4 },
      { category: "OTHER", label: "Private dinner cruise (optional)", price: 160, per: "GROUP", quantity: 1 },
    ];
    q.totalPrice = (545 * 4 + 160) * rate;
    q.pricePerPax = Math.round(q.totalPrice / 4);
    q.pricePerPaxUsd = 585;
  }
  // B6. Báo giá nhiều cỡ nhóm (khách chưa chốt số người)
  const b6 = req({ customerName: "Mr. Kenji Tanaka", status: "QUOTED", salesId: U.sales3.id, receivedAt: T(-10), quoteSentAt: T(-8), source: "B2B", pax: 6, days: 4, travelStart: T(90), nextFollowUpAt: T(5), customerType: "B2B" }, { email: "kenji.tanaka@example.com", nationality: "Japan" });
  {
    const q = mkCatalogQuote(b6, 1, { viewCount: 1 });
    q.paxTiers = [{ pax: 4, price: q.pricePerPaxUsd + 60, auto: false }, { pax: 8, price: Math.max(1, q.pricePerPaxUsd - 35), auto: false }, { pax: 10, price: Math.max(1, q.pricePerPaxUsd - 55), auto: false }];
  }
  // B6b. Tour xuyên Việt 12 ngày, 9 chặng nghỉ (dải lộ trình dài ở chương trình gửi khách)
  const b6b = req({ customerName: "Ms. Olivia Brown", status: "QUOTED", salesId: U.sales2.id, receivedAt: T(-7), quoteSentAt: T(-5), source: "Website", pax: 2, days: 12, travelStart: T(85), nextFollowUpAt: T(2) }, { email: "olivia.brown@example.com", nationality: "New Zealand" });
  {
    const q = mkCatalogQuote(b6b, 1, { title: "12D Vietnam from North to South", viewCount: 0 });
    const route = ["Hanoi", "Sapa", "Sapa", "Hanoi", "Ninh Binh", "Lan Ha Bay", "Hue", "Hoi An", "Hoi An", "Can Tho", "Ho Chi Minh City"];
    db.quoteDays = db.quoteDays.filter((d) => d.quoteId !== q.id);
    // Dịch vụ của bản mẫu 4 ngày về đúng chặng: khách sạn đêm 1, Ninh Bình ngày 5, tàu ngày 6
    db.quoteLines = db.quoteLines.map((l) => (l.quoteId !== q.id ? l : l.category === "HOTEL" ? { ...l, times: 1 } : l.category === "JOIN_TOUR" ? { ...l, dayNo: 5 } : l.category === "CRUISE" ? { ...l, dayNo: 6 } : l.dayNo === 4 ? { ...l, dayNo: 12 } : l));
    const t = quoteTotals(q, db.quoteLines.filter((l) => l.quoteId === q.id));
    Object.assign(q, { totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd });
    db.quoteDays.push(...[...route, undefined].map((place, i) => ({
      id: id("qd"), quoteId: q.id, dayNo: i + 1, overnight: place, meals: i ? "B" : undefined,
      title: !i ? "Hanoi arrival" : !place ? "Departure from Ho Chi Minh City" : place === route[i - 1] ? `A full day in ${place}` : `${route[i - 1]} – ${place}`,
      descriptionEn: place ? `Travel at an easy pace with your guide, with free time to explore ${place} on your own.` : "Free time until your transfer to the airport.",
    })));
  }
  // B7. Khách hỏi theo tour mẫu (ô Ref package) — seed-db gắn tour_product theo tên
  req({ customerName: "Ms. Hannah Schmidt", status: "CONTACTED", salesId: U.sales2.id, receivedAt: T(-3), source: "Website", pax: 2, days: 4, refPackage: "Northern Highlights 4D3N", travelStart: T(45), nextFollowUpAt: T(0) }, { email: "hannah.schmidt@example.com", nationality: "Austria" });
  // B8. Mất khách — có lý do
  const b8 = req({ customerName: "Mr. Ethan Brooks", status: "LOST", salesId: U.sales3.id, receivedAt: T(-40), quoteSentAt: T(-37), source: "FB Ads", pax: 2, days: 7, lostCode: "COMPETITOR", lostReason: "giá rẻ hơn", lostAt: T(-25) }, { phone: "+1 415 555 0142", nationality: "United States" });
  mkCatalogQuote(b8, 1, { status: "DECLINED", viewCount: 2 });
  req({ customerName: "Ms. Mia Rossi", status: "LOST", salesId: U.sales2.id, receivedAt: T(-100), source: "Fanpage", pax: 3, lostCode: "NO_REPLY", lostAt: T(-10) }, { phone: "+39 347 123 4567", nationality: "Italy" });
  req({ customerName: "Mr. Noah Wilson", status: "LOST", salesId: U.salesManager.id, receivedAt: T(-20), source: "Whatsapp", pax: 5, lostCode: "POSTPONED", lostReason: "sang năm sau", lostAt: T(-5) }, { phone: "+61 400 111 222", nationality: "Australia" });
  req({ customerName: "Unknown Seller", status: "LOST", salesId: U.sales2.id, receivedAt: T(-4), source: "FB Ads", lostCode: "JUNK", lostAt: T(-4) });
  // B8b. Đang làm dở mà chưa hẹn follow-up · request nguội đã qua ngày đến
  req({ customerName: "Mr. Peter Novak", status: "CONTACTED", salesId: U.sales2.id, receivedAt: T(-12), source: "Tripadvisor", pax: 2, days: 8, travelDateText: "March" }, { email: "peter.novak@example.com", nationality: "Czech Republic" });
  req({ customerName: "Ms. Laura Costa", status: "FOLLOW_UP", salesId: U.sales3.id, receivedAt: T(-110), quoteSentAt: T(-105), source: "Email", pax: 2, days: 6, travelStart: T(-8), nextFollowUpAt: T(-80) }, { email: "laura.costa@example.com", nationality: "Portugal" });
  // B9. Khách cũ quay lại (cùng hồ sơ khách với booking Emma)
  const emma = db.customers[0];
  const back = req({ customerName: emma.name, status: "CONTACTED", salesId: adminId, receivedAt: T(-1), source: "Khách cũ", pax: 2, days: 6, travelDateText: "Next autumn", customerNotes: "Lần này 2 vợ chồng, muốn đi miền Trung", customerId: emma.id, phone: emma.phone, email: emma.email, nationality: emma.nationality, nextFollowUpAt: T(4) });
  db.followUps.push({ id: id("fu"), requestId: back.id, date: T(-1), feedback: "Khách cũ nhắn lại, hỏi tour Hội An – Huế", byId: adminId });

  // =====================================================================
  // C. Booking theo vòng đời (+ D. tiền, F. kế toán)
  // =====================================================================
  // C1. Chốt nhưng CHƯA cọc — hạn cọc đã quá
  {
    const { b } = mkTrip({ name: "Mr. James Taylor", nationality: "United Kingdom", phone: "+44 7700 900789", email: "james.taylor@example.com", sales: U.sales2, source: "Website", received: -20, closed: -6, start: 40, adults: 2, plan: NORTH_4, margin: 0.22, status: "ACTIVE", opsStatus: "NOT_SENT" });
    mkInvoice(b, T(-6), { installments: [{ id: "dep1", part: "DEPOSIT", label: "Deposit", dueDate: T(-3), amount: null }, { id: "bal", part: "BALANCE", label: "Remaining balance", dueDate: null, amount: null }] });
  }
  // C2. Chốt hôm qua, hạn cọc sắp tới; invoice còn nháp
  {
    const { b } = mkTrip({ name: "Ms. Olivia Brown", nationality: "Canada", phone: "+1 604 555 0199", email: "olivia.brown@example.com", sales: U.sales3, source: "Tripadvisor", received: -10, closed: -1, start: 60, adults: 2, children: 1, plan: CENTRAL_5, margin: 0.2, status: "ACTIVE", opsStatus: "NOT_SENT" });
    mkInvoice(b, T(-1), { sent: false });
  }
  // C3. Đã cọc (chuyển khoản VND), chưa gửi điều hành
  {
    const { b } = mkTrip({ name: "Mr. Minh Tran", nationality: "Vietnam", phone: "+84 912 345 678", sales: U.salesManager, source: "Giới thiệu", received: -18, closed: -8, start: 25, adults: 4, plan: NORTH_4, margin: 0.18, status: "ACTIVE", opsStatus: "NOT_SENT", note: "Việt kiều về thăm quê, cần hoá đơn VAT công ty" });
    const { inv } = mkInvoice(b, T(-8), { currency: "VND" });
    pay(b, { invoiceId: inv.id, date: T(-6), currency: "VND", amount: Math.round(b.landTourVN * 0.3 / 1000) * 1000, kind: "DEPOSIT", method: "Bank Transfer (cty)" });
    Object.assign(b, { vatRequired: true, invoiceBuyerName: "Công ty TNHH Mẫu Minh Trần", invoiceTaxCode: "0100000001", invoiceAddress: "1 Đường Ví Dụ, Hà Nội", invoiceEmail: "ketoan@example.com" });
  }
  // C4. Đã chốt giá, chưa nhập dịch vụ nào → chưa có chi phí (Tổng quan: "chưa có chi phí", Biên ước tính)
  {
    const { b } = mkTrip({ name: "Ms. Hannah Fischer", nationality: "Germany", phone: "+49 151 5550123", email: "hannah.fischer@example.com", sales: U.sales2, source: "Website", received: -12, closed: -2, start: 45, adults: 2, plan: NORTH_4, margin: 0.2, status: "ACTIVE", opsStatus: "NOT_SENT" });
    db.services = db.services.filter((x) => x.bookingId !== b.id);
  }
  // C5. Khởi hành sau 2 ngày — còn dịch vụ chưa xác nhận, NCC cọc quá hạn
  {
    const { b, services } = mkTrip({ name: "Mr. Carlos Garcia", nationality: "Spain", phone: "+34 612 345 678", email: "garcia.family@example.com", sales: U.sales2, ops: U.ops1, source: "FB Ads", received: -35, closed: -25, start: 2, adults: 2, plan: NORTH_7, margin: 0.21, status: "ACTIVE", opsStatus: "IN_PROGRESS", svcStatus: ["BOOKED", "BOOKED", "BOOKED", "PENDING", "BOOKED", "REQUESTED", "PENDING", "BOOKED", "BOOKED", "ON_HOLD", "BOOKED"] });
    const { inv, deposit } = mkInvoice(b, T(-25));
    usd(b, inv.id, T(-23), deposit, "DEPOSIT", "Wise", "Wise");
    const cruise = services.find((s) => s.status === "ON_HOLD")!;
    Object.assign(cruise, { holdUntil: T(0), depositDue: T(-1), supplierNote: "Giữ 1 cabin tới hôm nay, cần cọc 50%" });
    // Nhà xe đã báo lái, đã gọi lại khách sạn chốt lịch
    Object.assign(services.find((s) => s.category === "TRANSPORT")!, { startTime: "10:30", driverInfo: "Anh Ví Dụ 0900 000 321 · 30A-000.01", reconfirmedAt: at(T(-1)) });
    Object.assign(services.find((s) => s.category === "HOTEL" && s.status === "BOOKED")!, { reconfirmedAt: at(T(-1)) });
    paySupplier(services.filter((s) => s.category === "HOTEL" && s.status === "BOOKED"), T(-10), "TK công ty VND", 0.3, { note: "Cọc 30%", createdById: U.ops1.id });
    assign(b, guides[0].id, drivers[0].id);
    db.opsLogs.push({ id: id("log"), bookingId: b.id, date: T(-1), content: "Nhắc NCC xác nhận guide + vé cáp treo, khách bay sau 2 ngày", byId: U.ops1.id, manual: true });
    db.internalNotes.push({ id: id("note"), bookingId: b.id, requestId: b.requestId, authorId: U.ops1.id, body: "Du thuyền đang giữ chỗ tới hôm nay — sales nhắc khách chốt phòng giúp", createdAt: at(T(-1), "03:00") });
  }
  // C6. Đang đi tour hôm nay — guide được tạm ứng, sẽ thu hộ phần còn lại
  {
    const { b } = mkTrip({ name: "Ms. Emily Davis", nationality: "United States", phone: "+1 212 555 0175", email: "emily.davis@example.com", sales: U.sales3, ops: U.ops2, source: "Website", received: -50, closed: -40, start: -3, adults: 3, plan: CENTRAL_5, margin: 0.23, status: "ACTIVE", opsStatus: "IN_PROGRESS" });
    const { inv, deposit } = mkInvoice(b, T(-40), { onepay: true });
    usd(b, inv.id, T(-38), deposit, "DEPOSIT", "OnePay", "OnePay");
    assign(b, centralGuide.id, centralDriver.id);
    Object.assign(b, { finalConfirmationAt: at(T(-5)) });
  }
  // C7. Vừa kết thúc — khách còn nợ balance, NCC chưa trả hết, chưa chốt
  {
    const { b, services } = mkTrip({ name: "Mr. William Clark", nationality: "Australia", phone: "+61 400 333 444", email: "william.clark@example.com", sales: U.sales2, ops: U.ops1, source: "Fanpage", received: -45, closed: -35, start: -9, adults: 2, plan: NORTH_7, margin: 0.2, status: "ACTIVE", opsStatus: "IN_PROGRESS" });
    const { inv, deposit } = mkInvoice(b, T(-35));
    usd(b, inv.id, T(-33), deposit, "DEPOSIT", "Wise", "Wise");
    paySupplier(services.slice(0, 4), T(-12), "TK công ty VND");
    paySupplier(services.slice(4, 6), T(-7), "TK công ty VND", 0.5, { note: "Cọc 50%" });
    assign(b, guides[1].id, drivers[1].id);
    db.opsLogs.push({ id: id("log"), bookingId: b.id, date: T(-4), content: "Tour kết thúc, khách hài lòng. Còn chờ khách chuyển balance.", byId: U.ops1.id, manual: true });
  }
  // C8. Kết thúc ~3 tuần trước — thu đủ (guide thu hộ balance + nộp lại), trả NCC đủ (trả gộp), phát sinh, chờ chốt
  const batch = id("batch");
  let c8: OpsService[] = [];
  {
    const { b, services } = mkTrip({ name: "Mrs. Isabella Moore", nationality: "United Kingdom", phone: "+44 7700 900321", email: "isabella.moore@example.com", sales: U.salesManager, ops: U.ops2, source: "Email", received: -70, closed: -55, start: -26, adults: 2, children: 2, plan: NORTH_4, margin: 0.22, status: "ACTIVE", opsStatus: "COMPLETED" });
    c8 = services;
    const { inv, deposit } = mkInvoice(b, T(-55));
    usd(b, inv.id, T(-53), deposit, "DEPOSIT", "Wise", "Wise");
    const balanceVnd = b.landTourVN - Math.round(deposit * rate);
    assign(b, guides[0].id, drivers[0].id);
    pay(b, { invoiceId: inv.id, date: T(-26), currency: "VND", amount: balanceVnd, kind: "BALANCE", method: "Tiền mặt", note: "Guide thu hộ ngày đến" });
    pay(b, { invoiceId: inv.id, date: T(-24), currency: "VND", amount: 1_500_000, kind: "BALANCE", method: "Tiền mặt", note: "Phát sinh bánh sinh nhật" });
    for (const s of services) Object.assign(s, { vat: "VAT", invoiceNo: `HD${String(1000 + db.services.indexOf(s)).slice(-4)}`, invoiceReceivedAt: T(-15), invoiceAmount: s.unitPrice * s.quantity, invoiceVatAmount: Math.round((s.unitPrice * s.quantity) / 11) });
    Object.assign(b, { vatRequired: true, invoiceBuyerName: "Isabella Moore", invoiceEmail: "isabella.moore@example.com" });
  }
  // C9. Kết thúc tháng trước — đã chốt (cùng đợt trả gộp với C8 cho du thuyền)
  {
    const { b, services } = mkTrip({ name: "Mr. Thomas Müller", nationality: "Germany", phone: "+49 160 9876 5432", email: "thomas.mueller@example.com", sales: U.sales3, ops: U.ops1, source: "Tripadvisor", received: off(monthDay(1, 1)) - 40, closed: off(monthDay(1, 1)) - 30, start: off(monthDay(1, 8)), adults: 2, plan: NORTH_4, margin: 0.24, status: "ACTIVE", opsStatus: "COMPLETED" });
    const { inv, deposit, remaining } = mkInvoice(b, b.closedAt);
    usd(b, inv.id, addDays(b.closedAt, 2), deposit, "DEPOSIT", "Wise", "Wise");
    usd(b, inv.id, b.startDate, remaining, "BALANCE", "Tiền mặt USD", "TK công ty USD");
    const cruise = [...services.filter((s) => s.description.startsWith("Du thuyền")), ...c8.filter((s) => s.description.startsWith("Du thuyền"))];
    paySupplier(cruise, addDays(b.endDate, 5), "TK công ty VND", 1, { note: "Trả gộp du thuyền 2 đoàn", batchId: batch, createdById: U.accountant.id });
    paySupplier(services.filter((s) => !s.description.startsWith("Du thuyền")), addDays(b.endDate, 4), "TK công ty VND");
    paySupplier(c8.filter((s) => !s.description.startsWith("Du thuyền")), T(-20), "TK công ty VND");
    assign(b, guides[1].id, drivers[0].id);
  }
  // C10. Huỷ — đã cọc, hoàn một phần, giữ phí huỷ; NCC thu phí huỷ
  {
    const { b, services } = mkTrip({ name: "Ms. Grace Lee", nationality: "Singapore", phone: "+65 8123 4567", email: "grace.lee@example.com", sales: U.sales3, ops: U.ops2, source: "FB Ads", received: -60, closed: -45, start: 15, adults: 2, plan: CENTRAL_5, margin: 0.2, status: "CANCELLED", opsStatus: "IN_PROGRESS" });
    const { inv, deposit } = mkInvoice(b, T(-45));
    const dep = usd(b, inv.id, T(-43), deposit, "DEPOSIT", "Wise", "Wise");
    for (const s of services) s.status = "CANCELLED";
    const fee = 1_000_000;
    db.services.push({ id: id("svc"), bookingId: b.id, category: "CANCELLATION", region: "Đà Nẵng", supplierName: services[1].supplierName, supplierId: services[1].supplierId, description: "Phí huỷ phòng khách sạn", date: T(-5), unitPrice: fee, quantity: 1, status: "BOOKED" });
    const keep = Math.round(dep.amount * 0.4);
    pay(b, { invoiceId: inv.id, date: T(-3), currency: "USD", originalAmount: Math.round(deposit * 0.6), fxRate: rate, amount: dep.amount - keep, kind: "REFUND", method: "Wise", note: "Hoàn 60% cọc" });
    Object.assign(b, { cancelReason: "HEALTH", cancelNote: "Khách nhập viện", cancelFee: keep, cancelledAt: T(-6), cancelledById: b.salesId });
    db.opsLogs.push({ id: id("log"), bookingId: b.id, date: T(-5), content: "Khách huỷ tour — đã báo huỷ toàn bộ NCC, khách sạn thu phí huỷ 1 đêm", byId: U.ops2.id, manual: true });
  }
  // C11. Đoàn B2B 20 khách — 2 sales (chính + hỗ trợ), invoice VND, cần VAT
  {
    const { b } = mkTrip({ name: "Sunrise Travel Co. (group)", nationality: "Korea", phone: "+82 10 1234 5678", email: "ops@sunrise-travel.example", sales: U.salesManager, support: U.sales2, ops: U.ops1, source: "B2B", received: -30, closed: -20, start: 18, adults: 20, plan: NORTH_4, margin: 0.13, status: "ACTIVE", opsStatus: "IN_PROGRESS", note: "Đoàn công ty, 1 FOC trưởng đoàn" });
    const { inv } = mkInvoice(b, T(-20), { currency: "VND" });
    pay(b, { invoiceId: inv.id, date: T(-15), currency: "VND", amount: Math.round(b.landTourVN * 0.5 / 1000) * 1000, kind: "DEPOSIT", method: "Bank Transfer (cty)" });
    Object.assign(b, { vatRequired: true, invoiceBuyerName: "Sunrise Travel Co., Ltd", invoiceTaxCode: "1234567890", invoiceAddress: "Seoul, Korea", invoiceEmail: "account@sunrise-travel.example" });
  }
  // C12. Booking cũ import từ sheet — không có request, chi phí là 1 dòng tổng, đã chốt trên sổ cũ
  {
    const start = monthDay(5, 10);
    const b: Booking = {
      id: id("bkg"), bookingNo: nextBookingNo(db.bookings.map((x) => x.bookingNo), start), code: buildTourCode({ start, tag: salesTag(U.sales2), name: "Mr. Peter Novak", days: 5, pax: 2 }), salesId: U.sales2.id, customerName: "Mr. Peter Novak",
      nationality: "Czech Republic", adults: 2, children: 0, closedAt: addDays(start, -40), startDate: start, endDate: addDays(start, 4), status: "ACTIVE",
      landTourVN: 42_000_000, landTourIntl: 0, airfare: 0, opsStatus: "COMPLETED", opsCompletedAt: addDays(start, 6),
    };
    db.bookings.push(b);
    db.services.push({ id: id("svc"), bookingId: b.id, category: "OTHER", description: IMPORT_COST_DESCRIPTION, unitPrice: 33_600_000, quantity: 1, status: "BOOKED" });
    pay(b, { date: addDays(start, -38), currency: "VND", amount: 12_600_000, kind: "DEPOSIT", method: "Bank Transfer (cá nhân)" });
    pay(b, { date: start, currency: "VND", amount: 29_400_000, kind: "BALANCE", method: "Tiền mặt" });
  }
  // C13. Margin thấp (dưới mức tối thiểu) — cảnh báo
  mkTrip({ name: "Mr. Arjun Patel", nationality: "India", phone: "+91 98765 43210", email: "arjun.patel@example.com", sales: U.sales3, ops: U.ops2, source: "Email", received: -25, closed: -14, start: 30, adults: 4, plan: NORTH_7, margin: 0.08, status: "ACTIVE", opsStatus: "IN_PROGRESS" });
  // C14. Margin cao bất thường khi đang điều (thiếu chi phí?) — cảnh báo
  {
    const { b, services } = mkTrip({ name: "Ms. Sophie Dubois", nationality: "France", phone: "+33 6 12 34 56 78", email: "sophie.dubois@example.com", sales: U.sales2, ops: U.ops1, source: "Website", received: -28, closed: -16, start: 12, adults: 2, plan: NORTH_4, margin: 0.25, status: "ACTIVE", opsStatus: "IN_PROGRESS" });
    db.services.splice(db.services.indexOf(services[4]), 1); // chưa nhập du thuyền → lãi đang cao
    // Giá bán bằng USD (db/0150): booking mẫu tính tiền tệ USD + tỷ giá riêng
    Object.assign(b, { currency: "USD", fxRate: rate, landTourVN: Math.round(b.landTourVN / rate), airfare: Math.round(b.airfare / rate) });
    const { inv, deposit } = mkInvoice(b, T(-16));
    usd(b, inv.id, T(-14), deposit, "DEPOSIT", "9pay", "9Pay");
  }
  // C15. Vừa huỷ — điều hành còn phải huỷ với NCC, còn phải hoàn khách một phần cọc
  {
    const { b, services } = mkTrip({ name: "Ms. Ingrid Larsen", nationality: "Norway", phone: "+47 412 34 567", email: "ingrid.larsen@example.com", sales: U.sales2, ops: U.ops1, source: "Website", received: -30, closed: -20, start: 24, adults: 2, plan: NORTH_4, margin: 0.2, status: "CANCELLED", opsStatus: "IN_PROGRESS" });
    Object.assign(b, { currency: "USD", fxRate: rate, landTourVN: Math.round(b.landTourVN / rate) });
    const { inv, deposit } = mkInvoice(b, T(-20));
    usd(b, inv.id, T(-19), deposit, "DEPOSIT", "Wise", "Wise");
    b.cancelUndo = services.map((s) => ({ id: s.id, status: s.status }));
    for (const s of services) s.pendingAction = "CANCEL";
    Object.assign(b, { cancelReason: "PLAN", cancelNote: "Khách dời sang năm sau", cancelFee: Math.round(deposit / 2), cancelledAt: T(-1), cancelledById: b.salesId });
    db.opsLogs.push({ id: id("log"), bookingId: b.id, date: T(-1), content: `${U.sales2.name} HUỶ booking: Khách đổi kế hoạch — Khách dời sang năm sau · ${services.length} dịch vụ cần huỷ với NCC`, byId: U.sales2.id });
  }
  // C16. Giữ chỗ (db/0187): khách chưa cọc, điều hành đã giữ phòng. Một booking còn hạn, một quá hạn
  const hold = (until: number, x: Omit<TripSpec, "status" | "opsStatus" | "children" | "margin">) => {
    const { b, lead, services } = mkTrip({ ...x, margin: 0.2, status: "ACTIVE", opsStatus: "IN_PROGRESS", svcStatus: x.plan.map((s) => (s.nights ? "ON_HOLD" : "PENDING")) });
    b.holdUntil = T(until);
    db.followUps.find((f) => f.requestId === lead.id && f.date === T(x.closed))!.feedback = "Khách ưng, xin giữ phòng trước rồi mới cọc";
    Object.assign(lead, { status: "FOLLOW_UP", nextFollowUpAt: b.holdUntil });
    for (const s of services) if (s.status === "ON_HOLD") s.holdUntil = T(until + 1);
    mkInvoice(b, T(x.closed), { sent: false, installments: defaultInstallments(T(x.closed), b.startDate).map((i) => (i.part === "DEPOSIT" ? { ...i, dueDate: b.holdUntil! } : i)) });
    return b;
  };
  hold(2, { name: "Ms. Freya Nilsson", nationality: "Sweden", phone: "+46 70 123 45 67", email: "freya.nilsson@example.com", sales: U.sales2, ops: U.ops1, source: "Website", received: -9, closed: -2, start: 33, adults: 2, plan: NORTH_4 });
  hold(-1, { name: "Mr. Hugo Laurent", nationality: "Belgium", phone: "+32 470 98 76 54", email: "hugo.laurent@example.com", sales: U.sales3, ops: U.ops2, source: "FB Ads", received: -14, closed: -6, start: 21, adults: 4, plan: CENTRAL_5 });
  // E. Rải các tháng trước: tour đã xong, thu đủ, trả NCC đủ, đã chốt (để báo cáo tháng / hoa hồng / KPI có số)
  const past: [User, User, string, string, string, number, number][] = [
    [U.sales2, U.ops1, "Mr. Henry Evans", "United Kingdom", "+44 7700 900654", 2, 4],
    [U.salesManager, U.ops2, "Ms. Ava Thompson", "Canada", "+1 416 555 0123", 2, 2],
    [U.sales3, U.ops1, "Mr. Jack White", "Australia", "+61 400 555 666", 3, 6],
    [U.sales2, U.ops2, "Ms. Lily Harris", "New Zealand", "+64 21 555 7890", 3, 3],
    [U.salesManager, U.ops1, "Mr. Leo Martin", "Belgium", "+32 470 12 34 56", 4, 2],
    [U.sales3, U.ops2, "Ms. Zoe Walker", "Ireland", "+353 87 123 4567", 1, 2],
  ];
  past.forEach(([sales, ops, name, nat, phone, back, adults], i) => {
    const start = off(monthDay(back, 5 + i * 3));
    const { b, services } = mkTrip({ name, nationality: nat, phone, email: `${name.split(" ").at(-1)!.toLowerCase()}@example.com`, sales, ops, source: ["Website", "FB Ads", "Tripadvisor", "Khách cũ"][i % 4], received: start - 50, closed: start - 35, start, adults, plan: i % 2 ? CENTRAL_5 : NORTH_4, margin: 0.18 + (i % 3) * 0.03, status: "ACTIVE", opsStatus: "COMPLETED" });
    const { inv, deposit, remaining } = mkInvoice(b, b.closedAt);
    usd(b, inv.id, addDays(b.closedAt, 2), deposit, "DEPOSIT", i % 2 ? "OnePay" : "Wise", i % 2 ? "OnePay" : "Wise");
    usd(b, inv.id, b.startDate, remaining, "BALANCE", "Tiền mặt USD", "TK công ty USD");
    paySupplier(services, addDays(b.endDate, 5 + i), "TK công ty VND");
    for (const s of services) if (i % 3 !== 2) Object.assign(s, { vat: "VAT", invoiceNo: `HD${7000 + db.services.indexOf(s)}`, invoiceReceivedAt: addDays(b.endDate, 10) });
  });

  // F. Thu chi công ty (module Tài chính): chi cố định hằng tháng, quảng cáo, lương, lãi tiền gửi, rút tiền mặt;
  //    danh mục lấy theo tên (có sẵn từ db/0124) — seed-db đổi "cat:<tên>" thành id
  const txn = (t: Omit<FinTxn, "id" | "currency"> & { currency?: FinTxn["currency"] }) => db.finTxns.push({ id: id("txn"), currency: "VND", createdById: U.accountant.id, ...t });
  const bank = fundId.get("TK công ty VND")!, cash = fundId.get("Tiền mặt")!;
  for (let back = 5; back >= 0; back--) {
    const day = (n: number) => { const d = addDays(monthDay(back, 1), n - 1); return d <= today ? d : undefined; };
    const out = (n: number, cat: string, amount: number, accountId: ID, note?: string, counterparty?: string, extra?: Partial<FinTxn>) => { const date = day(n); if (date) txn({ kind: "EXPENSE", date, amount, accountId, categoryId: `cat:${cat}`, note, counterparty, method: accountId === cash ? "Tiền mặt" : "Chuyển khoản", ...extra }); };
    out(5, "Thuê văn phòng", 15_000_000, bank, "Tiền thuê tháng", "Chủ nhà (mẫu)", { hasInvoice: true, attachment: "https://example.com/hoa-don-thue-nha" });
    out(8, "Điện, nước, internet, điện thoại", 1_200_000 + back * 50_000, bank);
    out(10, "Phần mềm & dịch vụ online", 2_400_000, bank, "Google Workspace, hosting");
    out(12, "Quảng cáo & marketing", 8_000_000 + (back % 3) * 2_000_000, bank, "Quảng cáo mạng xã hội");
    out(15, "Văn phòng phẩm, công cụ dụng cụ", 600_000, cash);
    out(20, "Tiếp khách, công tác phí", 1_500_000, cash);
    out(28, "Phí ngân hàng", 350_000, bank);
    if (back > 0) out(10, "Trả lương nhân viên", 95_000_000, bank, "Lương tháng trước");
    const d3 = day(3);
    if (d3) txn({ kind: "TRANSFER", date: d3, amount: 5_000_000, accountId: bank, toAccountId: cash, note: "Rút tiền mặt quỹ" });
    const d25 = day(25);
    if (d25) txn({ kind: "INCOME", date: d25, amount: 180_000, accountId: bank, categoryId: "cat:Lãi tiền gửi" });
  }
  // Tạm ứng guide: tour đang chạy còn giữ tiền; tour đã xong hoàn ứng phần thừa
  const running = db.bookings.find((b) => b.opsStatus === "IN_PROGRESS" && b.startDate <= today && b.endDate >= today && db.assignments.some((a) => a.bookingId === b.id && guides.some((g) => g.id === a.resourceId)));
  const runningGuide = running && db.assignments.find((a) => a.bookingId === running.id && guides.some((g) => g.id === a.resourceId))!.resourceId;
  if (running && runningGuide) txn({ kind: "GUIDE_ADVANCE", date: running.startDate, amount: 6_000_000, accountId: cash, bookingId: running.id, resourceId: runningGuide, note: "Tạm ứng vé tham quan, tips" });
  // Khoản điều hành tự ghi: 2 khoản trả NCC + 1 tạm ứng guide của một tour đang điều hành còn nợ NCC
  const paidSvc = new Map<string, number>();
  for (const p of db.supplierPayments) paidSvc.set(p.opsServiceId, (paidSvc.get(p.opsServiceId) ?? 0) + p.amount);
  const svcDue = (s: (typeof db.services)[number]) => s.status === "CANCELLED" ? 0 : s.unitPrice * s.quantity - (paidSvc.get(s.id) ?? 0);
  const asking = db.bookings.find((b) => b.opsStatus === "IN_PROGRESS" && b.opsOwnerId && db.services.filter((s) => s.bookingId === b.id && svcDue(s) > 0).length >= 2);
  if (asking) {
    for (const s of db.services.filter((x) => x.bookingId === asking.id && svcDue(x) > 0).slice(0, 2)) {
      txn({ kind: "SUPPLIER_PAY", date: addDays(today, -1), amount: svcDue(s), accountId: bank, method: "Chuyển khoản", bookingId: asking.id, opsServiceId: s.id, createdById: asking.opsOwnerId });
    }
    if (guides[0]) txn({ kind: "GUIDE_ADVANCE", date: today, amount: 2_000_000, accountId: cash, bookingId: asking.id, resourceId: guides[0].id, note: "Tạm ứng vé tham quan", createdById: asking.opsOwnerId });
  }
  const lastDone = db.bookings.filter((b) => b.opsStatus === "COMPLETED" && b.endDate < today).sort((a, b) => b.endDate.localeCompare(a.endDate))[0];
  if (lastDone && guides[1]) {
    txn({ kind: "GUIDE_ADVANCE", date: addDays(lastDone.startDate, -1), amount: 4_000_000, accountId: cash, bookingId: lastDone.id, resourceId: guides[1].id, note: "Tạm ứng chi phí trên tour" });
    txn({ kind: "GUIDE_RETURN", date: addDays(lastDone.endDate, 1), amount: 4_000_000, accountId: cash, bookingId: lastDone.id, resourceId: guides[1].id, note: "Hoàn ứng" });
  }

  // =====================================================================
  // G. Tính năng 12/2026: giá cũ / Tết, chương trình làm ngoài, guide nhận tiền, khách tự đặt, tài khoản đã nhường email
  // =====================================================================
  // G1. Báo giá nháp đi năm sau: khách sạn + tàu mới có giá năm nay → nhãn "giá <năm>"
  const swapLine = (q: Quote, from: string, to: string, times?: number) => {
    const l = db.quoteLines.find((x) => x.quoteId === q.id && x.name.startsWith(from)), p = db.products.find((x) => x.name === to);
    if (!l || !p) throw new Error(`Seed: thiếu ${from} / ${to}`);
    const pax = q.adults + q.children;
    const cost = catalogCost(db.productPrices.filter((x) => x.productId === p.id), p.unit, addDays(q.startDate!, Math.max(0, (l.dayNo ?? 1) - 1)), { usdRate: q.usdRate, pax, nights: times ?? l.times }) ?? 0;
    const cabins = p.category === "CRUISE" && p.unit === "PAX" ? 2 : undefined; // giá / cabin đôi
    Object.assign(l, { productId: p.id, name: p.name, unit: p.unit, unitCost: cost, perPax: cabins, quantity: cabins ? costRooms(pax, Math.ceil(pax / cabins)) : l.quantity, times: times ?? l.times });
  };
  const draftQuote = (r: Lead, swaps: [string, string, number?][]) => {
    const q = mkCatalogQuote(r, 1, { status: "DRAFT", sentAt: undefined, viewCount: 0, createdAt: at(T(-1)), updatedAt: at(T(-1)) });
    for (const x of swaps) swapLine(q, ...x);
    const t = quoteTotals(q, db.quoteLines.filter((l) => l.quoteId === q.id));
    Object.assign(q, { totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd });
  };
  // B2: đoàn 3 khách, 1 khách ở phòng đơn — phụ thu cộng vào tổng đoàn
  draftQuote(b2, []);
  {
    const q = db.quotes.at(-1)!;
    const ls = db.quoteLines.filter((l) => l.quoteId === q.id);
    for (const l of ls) if (l.unit === "ROOM_NIGHT") l.quantity = costRooms(3, q.rooms, 1); // ghép đôi, nửa phòng còn lại do phụ thu trả
    Object.assign(q, { singleGuests: 1, singleSupplement: singleSupplementSell(singleSupplementCost(ls), q.marginLand) });
    const t = quoteTotals(q, ls);
    Object.assign(q, { totalCost: t.totalCost, totalPrice: t.totalPrice });
  }
  const g1 = req({ customerName: "Ms. Clara Jensen", status: "CONTACTED", salesId: U.sales2.id, receivedAt: T(-2), source: "Website", pax: 2, days: 4, travelStart: `${ty + 1}-03-10`, nextFollowUpAt: T(1), star: "3*", customerNotes: "Asking early for next year" }, { email: "clara.jensen@example.com", nationality: "Denmark" });
  draftQuote(g1, [["Khách sạn Hoa Sen Hà Nội", "Phố Cổ Boutique – Deluxe"], ["Du thuyền Ngọc Trai", "Du thuyền Hải Âu – 2N1Đ – Deluxe Double", 1]]);
  // G2. Đi đúng Tết: khách sạn chưa có giá Tết → cảnh báo khi gửi
  const tet = [ty, ty + 1].map(tetDay).find((d) => d && d > T(14));
  if (tet) {
    const g2 = req({ customerName: "Mr. Marco Bianchi", status: "CONTACTED", salesId: U.sales3.id, receivedAt: T(-3), source: "FB Ads", pax: 4, days: 4, travelStart: tet, nextFollowUpAt: T(2), star: "4*", customerNotes: "Want to be in Hanoi for Lunar New Year" }, { phone: "+39 320 555 0101", nationality: "Italy" });
    draftQuote(g2, [["Khách sạn Hoa Sen Hà Nội", "Phố Cổ Boutique – Deluxe"]]);
  }
  // G3. Tài khoản đã nhường email cho người mới: khoá, còn 1 request đang mở cần người theo tiếp
  db.users.push({ ...U.sales3, id: "u_s4_old", name: "Trịnh Hoài Nam", email: retiredEmail("sales_4_cu", "sales4@emoasia.demo", new Set()), codeTag: undefined, salesCode: "sales_4_cu", kpiTarget: 0, active: false });
  req({ customerName: "Ms. Ingrid Olsen", status: "FOLLOW_UP", salesId: "u_s4_old", receivedAt: T(-9), source: "Whatsapp", pax: 2, days: 9, travelDateText: "November", nextFollowUpAt: T(-1) }, { phone: "+47 412 34 567", nationality: "Norway" });
  // G4. Sắp đi, điều hành đang làm: khách tự đặt 1 khách sạn, guide trong danh bạ nhận tiền, ghi chú dịch vụ, Việc còn lại.
  //     seed-db gửi thêm bản Booking form v2 cho booking này (1 dòng cần đổi, 1 dòng cần huỷ, 1 dòng mới)
  {
    const { b, services } = mkTrip({ name: FORM_V2_CUSTOMER, nationality: "Netherlands", phone: "+31 6 1234 5678", email: "devries@example.com", sales: U.sales2, ops: U.ops1, source: "Tripadvisor", received: -32, closed: -22, start: 8, adults: 2, plan: NORTH_7, margin: 0.21, status: "ACTIVE", opsStatus: "IN_PROGRESS" });
    const { inv, deposit } = mkInvoice(b, T(-22));
    usd(b, inv.id, T(-20), deposit, "DEPOSIT", "Wise", "Wise");
    const by = (n: string) => services.find((s) => s.description.startsWith(n))!;
    Object.assign(by("Mây Núi"), { selfBooked: true, unitPrice: 0, supplierId: undefined, supplierName: undefined, note: "Khách tự đặt qua Booking.com, chỉ cần xe đón" });
    Object.assign(by("Guide"), { supplierId: undefined, supplierName: guides[1].name, resourceId: guides[1].id, contactInfo: guides[1].phone });
    Object.assign(by("Khách sạn Hoa Sen"), { detail: "1 phòng đôi, tầng cao", note: "Khách kỷ niệm ngày cưới — xin trang trí phòng" });
    Object.assign(b, { opsTodo: "Gọi lại Mây Núi xác nhận giờ check-in sớm\nIn phiếu guide", formNote: "Khách lớn tuổi, đi chậm" });
    assign(b, guides[1].id, drivers[1].id);
    db.travellers.filter((t) => t.bookingId === b.id).forEach((t, i) => { t.passportNo = `X000000${i + 1}`; t.passportExpiry = i ? addDays(b.startDate, 900) : addDays(b.startDate, 60); });
  }
  // G5. Chương trình làm ngoài app: bản giá tay + Itinerary là link, kèm link ở Tài liệu
  {
    const { b } = mkTrip({ name: PAX_CHANGE_CUSTOMER, nationality: "Israel", phone: "+972 50 123 4567", email: "david.cohen@example.com", sales: U.salesManager, ops: U.ops2, source: "Giới thiệu", received: -24, closed: -13, start: 21, adults: 4, plan: CENTRAL_5, margin: 0.2, status: "ACTIVE", opsStatus: "IN_PROGRESS" });
    mkInvoice(b, T(-13));
    const url = "https://docs.google.com/document/d/demo-program";
    const q: Quote = {
      id: id("quo"), bookingId: b.id, revision: 1, status: "SENT", title: "5D Da Nang – Hoi An – Hue", startDate: b.startDate, adults: 4, children: 0, rooms: 2, marginLand: 20, marginFlight: 8, marginOverseas: 10, usdRate: rate,
      pricingMode: "MANUAL", currency: "USD", itinerarySource: "LINK", itineraryUrl: url, totalCost: 0, totalPrice: b.landTourVN, pricePerPax: Math.round(b.landTourVN / 4), pricePerPaxUsd: Math.round(b.landTourVN / 4 / rate),
      priceLines: [{ category: "LAND_VN", label: "Private tour — 4 pax", price: Math.round(b.landTourVN / 4 / rate), per: "PAX", quantity: 4 }], createdById: b.salesId, createdAt: at(b.closedAt), updatedAt: at(b.closedAt), sentAt: at(b.closedAt),
    };
    db.quotes.push(q);
    b.acceptedQuoteId = q.id;
    db.documents.push({ id: id("doc"), bookingId: b.id, kind: "PROGRAM", label: "Program (Google Docs)", url, createdAt: b.closedAt });
  }

  // Kênh bán: 1 đại lý gửi khách (1 request đang báo giá, 1 tour đã đi), 1 đại lý chưa gửi ai, 1 booking từ sàn
  const agency: DB["customers"][number] = { id: id("cus"), name: "Lotus Partners Travel (mẫu)", email: "b2b@lotus-partners.example.com", agency: true, sharePct: 40 };
  db.customers.push(agency, { id: id("cus"), name: "Bamboo Trips Agency (mẫu)", agency: true });
  const sell = (name: string, channel: Channel, partnerId?: string) => {
    for (const x of [...db.requests, ...db.bookings]) if (x.customerName === name) Object.assign(x, { channel, partnerId });
  };
  sell("Mr. Kenji Tanaka", "B2B", agency.id);
  sell("Mr. William Clark", "B2B", agency.id);
  sell("Ms. Hannah Fischer", "OTA");

  // Thông báo cho các vai trò
  const firstOpen = db.bookings.find((b) => b.opsOwnerId === U.ops1.id && b.opsStatus === "IN_PROGRESS");
  if (firstOpen) db.seedNotifications!.push({ id: id("ntf"), userId: U.ops1.id, actorId: firstOpen.salesId, kind: "OPS_ASSIGNED", bookingId: firstOpen.id, requestId: firstOpen.requestId, text: `Booking mới gửi điều hành: ${firstOpen.code}`, createdAt: at(firstOpen.sentToOpsAt ?? T(-1), "03:00") });

  // Tour đã hoàn tất: chụp doanh thu / chi phí / hoa hồng như lúc bấm Hoàn tất tour (completeOps)
  const users = new Map(db.users.map((u) => [u.id, u]));
  for (const b of db.bookings.filter((x) => x.opsStatus === "COMPLETED")) {
    const f = bookingFinance(b, db.services.filter((s) => s.bookingId === b.id), db.payments.filter((p) => p.bookingId === b.id), db.supplierPayments, db.settings, today, bookingExtras(db.finTxns, b.id), { invoices: db.customerInvoices.filter((x) => x.bookingId === b.id) });
    const c = bookingCommission(b, f, users), day = b.opsCompletedAt ?? b.endDate;
    b.commissionSnapshot = commissionSnapshotOf(c, day);
    b.closeSnapshot = closeSnapshotOf(f, at(day));
    // Kế toán quyết toán dần: tour hoàn tất trong 30 ngày gần đây còn chờ
    if (day < T(-30)) { b.settledAt = at(addDays(day, 6)); b.settledById = U.accountant.id; }
  }
}
