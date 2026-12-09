/**
 * Thêm nhiều case GIẢ cho bản demo / chạy local (tên khách, nhân viên hư cấu; ngày tương đối so với hôm nay):
 * request ở mọi trạng thái, booking ở mọi chặng (chưa cọc → đang đi → kết thúc còn nợ → quyết toán → huỷ / import cũ),
 * thanh toán USD / VND, trả NCC (một phần / đủ / trả gộp), sổ guide, thu chi công ty, khoá sổ — rải nhiều tháng
 * để báo cáo, hoa hồng & KPI có số. Booking mẫu Emma (seed.ts) giữ nguyên, đứng đầu danh sách.
 */
import { PRODUCT_TO_SERVICE, priceFor, type Product, type Region } from "../domain/catalog";
import { buildTourCode, salesTag } from "../domain/code";
import { phoneKey } from "../domain/customer";
import { addDays } from "../domain/dates";
import { defaultInstallments, defaultInvoiceLines, invoiceNumber, invoiceTotals, type CustomerInvoice, type Installment } from "../domain/invoice";
import { quoteTotals, type Quote, type QuoteLine } from "../domain/quote";
import { settlementFigures, settlementSnapshot, type GuideLedgerEntry } from "../domain/accounting";
import { IMPORT_COST_DESCRIPTION } from "../domain/suppliers";
import type { Booking, BookingStatus, ID, ISODate, Lead, OpsService, OpsStatus, Payment, ServiceStatus, User } from "../domain/types";
import { demoItinerary } from "./seed-quotes";
import { DEMO_USERS } from "./seed-users";
import type { DB } from "./seed";

type Ctx = { id: (p: string) => string; today: ISODate; adminId: ID };

/** Dịch vụ trong lịch trình mẫu: tên sản phẩm (đầu tên), ngày thứ mấy, số đêm (phòng) */
type Step = { n: string; day: number; nights?: number; region?: Region };
const NORTH_4: Step[] = [
  { n: "Đón/tiễn sân bay Nội Bài", day: 1 }, { n: "Khách sạn Hoa Sen Hà Nội", day: 1, nights: 2 }, { n: "Tour ghép Ninh Bình", day: 2 },
  { n: "Hà Nội – Hạ Long 1 chiều", day: 3 }, { n: "Du thuyền Ngọc Trai", day: 3, nights: 1 }, { n: "Đón/tiễn sân bay Nội Bài", day: 4 },
];
const NORTH_7: Step[] = [
  { n: "Đón/tiễn sân bay Nội Bài", day: 1 }, { n: "Khách sạn Hoa Sen Hà Nội", day: 1, nights: 2 }, { n: "Hà Nội city tour cả ngày", day: 2 },
  { n: "Guide tiếng Anh cả ngày", day: 2, region: "NORTH" }, { n: "Hà Nội – Sapa 1 chiều", day: 3 }, { n: "Mây Núi Sapa Lodge", day: 3, nights: 2 },
  { n: "Vé cáp treo Fansipan", day: 4 }, { n: "Hà Nội – Sapa 1 chiều", day: 5 }, { n: "Hà Nội – Hạ Long 1 chiều", day: 6 },
  { n: "Du thuyền Ngọc Trai", day: 6, nights: 1 }, { n: "Đón/tiễn sân bay Nội Bài", day: 7 },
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
  const acc = (name: string) => db.finAccounts.find((a) => a.name === name)!.id;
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
      const cost = priceFor(db.productPrices.filter((x) => x.productId === p.id), p.unit, d, pax)?.cost ?? 0;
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
      id: id("bkg"), code, requestId: lead.id, salesId: s.sales.id, supportSalesId: s.support?.id, customerName: s.name, phone: s.phone, email: s.email,
      nationality: s.nationality, adults: s.adults, children: s.children ?? 0, closedAt: T(s.closed), startDate: start, endDate: end, status: s.status,
      landTourVN, landTourIntl: 0, airfare: s.airfare ?? 0, note: s.note, opsStatus: s.opsStatus,
      sentToOpsAt: s.opsStatus !== "NOT_SENT" ? T(s.closed + 1) : undefined, opsOwnerId: s.opsStatus !== "NOT_SENT" ? s.ops?.id : undefined,
      opsCompletedAt: s.opsStatus === "COMPLETED" ? addDays(end, 2) : undefined, opsCompletedById: s.opsStatus === "COMPLETED" ? s.ops?.id : undefined,
      bkkStatus: "Booking", cutOffDate: addDays(start, -7), settlementStatus: "OPEN",
    };
    for (const x of services) x.bookingId = b.id;
    db.bookings.push(b);
    db.services.push(...services);
    lead.bookingId = b.id;
    if (b.sentToOpsAt) {
      db.budgets.push({
        id: id("bud"), bookingId: b.id, price: landTourVN + b.airfare, cost, source: "SEND_TO_OPS", createdById: s.sales.id,
        lines: services.map((x) => ({ category: x.category, description: x.description, supplierName: x.supplierName, amount: x.unitPrice * x.quantity })),
      });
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
  const token = () => `SeedInvoice${"ABCDEFGHJKLMNPQRSTUVWXYZ"[tokenNo++ % 24]}abcdefgh234`.slice(0, 24);
  const mkInvoice = (b: Booking, issued: ISODate, o: { currency?: "USD" | "VND"; sent?: boolean; installments?: Installment[]; no?: number; by?: ID } = {}) => {
    const cur = o.currency ?? "USD";
    const inv: CustomerInvoice = {
      id: id("inv"), bookingId: b.id, invoiceNo: invoiceNumber(b.code, o.no ?? 1), issuedDate: issued, currency: cur, fxRate: rate,
      lines: defaultInvoiceLines(b, rate, cur), depositLandPct: 30, depositOtherPct: 100, installments: o.installments ?? defaultInstallments(issued, b.startDate),
      adjustments: [], docMode: "INVOICE", versions: [], status: o.sent === false ? "DRAFT" : "SENT", token: o.sent === false ? undefined : token(),
      sentAt: o.sent === false ? undefined : at(issued, "04:00"), viewCount: o.sent === false ? 0 : 1, createdById: o.by ?? b.salesId,
      firstViewedAt: o.sent === false ? undefined : at(issued, "10:00"), lastViewedAt: o.sent === false ? undefined : at(issued, "10:00"),
    };
    db.customerInvoices.push(inv);
    const t = invoiceTotals(inv);
    return { inv, deposit: t.totalDeposit, remaining: t.totalRemaining };
  };
  const pay = (b: Booking, p: Omit<Payment, "id" | "bookingId" | "amount"> & { amount?: number }) => {
    const amount = p.amount ?? Math.round((p.originalAmount ?? 0) * (p.fxRate ?? rate));
    const row: Payment = { id: id("pay"), bookingId: b.id, ...p, amount };
    db.payments.push(row);
    return row;
  };
  const usd = (b: Booking, invoiceId: ID, date: ISODate, amountUsd: number, kind: Payment["kind"], method: string, account: string, extra: Partial<Payment> = {}) =>
    pay(b, { invoiceId, date, currency: "USD", originalAmount: amountUsd, fxRate: rate, kind, method, accountId: acc(account), ...extra });
  const paySupplier = (svcs: OpsService[], date: ISODate, account: string, share = 1, extra: { note?: string; batchId?: ID; createdById?: ID } = {}) => {
    for (const s of svcs) {
      db.supplierPayments.push({ id: id("sp"), opsServiceId: s.id, date, amount: Math.round(s.unitPrice * s.quantity * share), method: "Chuyển khoản", accountId: acc(account), ...extra });
    }
  };
  const ledger = (b: Booking, resourceId: ID, kind: GuideLedgerEntry["kind"], amount: number, date: ISODate, note: string, account?: string) =>
    db.guideLedger.push({ id: id("gl"), bookingId: b.id, resourceId, kind, amount, date, note, accountId: account ? acc(account) : undefined, createdById: b.opsOwnerId });
  const assign = (b: Booking, ...resourceIds: ID[]) => {
    for (const r of resourceIds) db.assignments.push({ id: id("asg"), resourceId: r, bookingId: b.id, dateFrom: b.startDate, dateTo: b.endDate });
  };
  const settle = (b: Booking, status: "SUBMITTED" | "APPROVED", by: User) => {
    b.settlementStatus = status;
    b.settlementSubmittedAt = at(addDays(b.endDate, 3));
    b.settlementSubmittedById = b.opsOwnerId;
    if (status === "APPROVED") {
      b.settledAt = at(addDays(b.endDate, 6));
      b.settledById = by.id;
    }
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
  req({ customerName: "Ms. Chloe Martin", status: "NEW", receivedAt: T(-1), source: "Website", pax: 4, days: 8, customerNotes: "Family with 2 teens, North + Central" }, { email: "chloe.martin@example.com", nationality: "France" });
  // B2. Đã liên hệ, hẹn gọi lại
  const b2 = req({ customerName: "Mr. Daniel Weber", status: "CONTACTED", salesId: U.sales2.id, receivedAt: T(-2), source: "Whatsapp", pax: 3, days: 6, travelStart: T(75), nextFollowUpAt: T(1) }, { phone: "+49 151 2345 6789", nationality: "Germany" });
  db.followUps.push({ id: id("fu"), requestId: b2.id, date: T(-1), feedback: "Gọi WhatsApp, khách muốn thêm 1 ngày Sapa — hẹn gửi lịch trình", byId: U.sales2.id });
  // B3. Follow-up quá hạn (đã gửi báo giá, khách chưa trả lời)
  const b3 = req({ customerName: "Mrs. Sarah Johnson", status: "FOLLOW_UP", salesId: U.sales3.id, receivedAt: T(-15), quoteSentAt: T(-12), source: "Tripadvisor", pax: 2, days: 4, travelStart: T(40), nextFollowUpAt: T(-3) }, { email: "sarah.johnson@example.com", nationality: "United States" });
  db.followUps.push(
    { id: id("fu"), requestId: b3.id, date: T(-12), feedback: "Gửi báo giá RV1", byId: U.sales3.id },
    { id: id("fu"), requestId: b3.id, date: T(-7), feedback: "Nhắc lần 1 qua email, chưa trả lời", byId: U.sales3.id },
  );
  const mkCatalogQuote = (r: Lead, rev: number, extra: Partial<Quote>) => {
    const it = demoItinerary(db, r.travelStart ?? T(30), r.pax ?? 2);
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
  const b4 = req({ customerName: "Mr. Lucas Silva", status: "QUOTED", salesId: U.sales2.id, receivedAt: T(-6), quoteSentAt: T(-4), source: "Fanpage", pax: 2, days: 4, travelStart: T(50), nextFollowUpAt: T(2) }, { phone: "+55 11 98765 4321", nationality: "Brazil" });
  mkCatalogQuote(b4, 1, { viewCount: 4, firstViewedAt: at(T(-4), "13:00"), lastViewedAt: at(T(-1), "15:20") });
  db.seedNotifications!.push({ id: id("ntf"), userId: U.sales2.id, kind: "QUOTE_VIEWED", requestId: b4.id, createdAt: at(T(-1), "15:20") });
  // B5. Báo giá giá tay (USD), nhiều dòng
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
  // B7. Khách hỏi theo tour mẫu (ô Ref package) — seed-db gắn tour_product theo tên
  req({ customerName: "Ms. Hannah Schmidt", status: "CONTACTED", salesId: U.sales2.id, receivedAt: T(-3), source: "Website", pax: 2, days: 4, refPackage: "Northern Highlights 4D3N", travelStart: T(45), nextFollowUpAt: T(0) }, { email: "hannah.schmidt@example.com", nationality: "Austria" });
  // B8. Mất khách — có lý do
  const b8 = req({ customerName: "Mr. Ethan Brooks", status: "LOST", salesId: U.sales3.id, receivedAt: T(-40), quoteSentAt: T(-37), source: "FB Ads", pax: 2, days: 7, lostReason: "Khách chọn công ty khác (giá rẻ hơn)" }, { phone: "+1 415 555 0142", nationality: "United States" });
  mkCatalogQuote(b8, 1, { status: "DECLINED", viewCount: 2 });
  req({ customerName: "Ms. Mia Rossi", status: "LOST", salesId: U.sales2.id, receivedAt: T(-100), source: "Fanpage", pax: 3, lostReason: "Không phản hồi sau 90 ngày" }, { phone: "+39 347 123 4567", nationality: "Italy" });
  req({ customerName: "Mr. Noah Wilson", status: "LOST", salesId: U.salesManager.id, receivedAt: T(-20), source: "Whatsapp", pax: 5, lostReason: "Khách hoãn chuyến sang năm sau" }, { phone: "+61 400 111 222", nationality: "Australia" });
  // B9. Khách cũ quay lại (cùng hồ sơ khách với booking Emma)
  const emma = db.customers[0];
  const back = req({ customerName: emma.name, status: "CONTACTED", salesId: adminId, receivedAt: T(-1), source: "Khách cũ", pax: 2, days: 6, travelDateText: "Next autumn", customerNotes: "Lần này 2 vợ chồng, muốn đi miền Trung", customerId: emma.id, phone: emma.phone, email: emma.email, nationality: emma.nationality, nextFollowUpAt: T(4) });
  db.followUps.push({ id: id("fu"), requestId: back.id, date: T(-1), feedback: "Khách cũ nhắn lại, hỏi tour Hội An – Huế", byId: adminId });

  // =====================================================================
  // C. Booking theo vòng đời (+ D. tiền, F. kế toán)
  // =====================================================================
  // C1. Chốt nhưng CHƯA cọc — hạn cọc đã quá
  {
    const { b } = mkTrip({ name: "Mr. James Taylor", nationality: "United Kingdom", phone: "+44 7700 900789", email: "james.taylor@example.com", sales: U.sales2, source: "Website", received: -20, closed: -6, start: 40, adults: 2, plan: NORTH_4, margin: 0.22, status: "PENDING", opsStatus: "NOT_SENT" });
    mkInvoice(b, T(-6), { installments: [{ id: "dep1", part: "DEPOSIT", label: "Deposit", dueDate: T(-3), amount: null }, { id: "bal", part: "BALANCE", label: "Remaining balance", dueDate: null, amount: null }] });
  }
  // C2. Chốt hôm qua, hạn cọc sắp tới; invoice còn nháp
  {
    const { b } = mkTrip({ name: "Ms. Olivia Brown", nationality: "Canada", phone: "+1 604 555 0199", email: "olivia.brown@example.com", sales: U.sales3, source: "Tripadvisor", received: -10, closed: -1, start: 60, adults: 2, children: 1, plan: CENTRAL_5, margin: 0.2, status: "PENDING", opsStatus: "NOT_SENT" });
    mkInvoice(b, T(-1), { sent: false });
  }
  // C3. Đã cọc (chuyển khoản VND), chưa gửi điều hành
  {
    const { b } = mkTrip({ name: "Mr. Minh Tran", nationality: "Vietnam", phone: "+84 912 345 678", sales: U.salesManager, source: "Giới thiệu", received: -18, closed: -8, start: 25, adults: 4, plan: NORTH_4, margin: 0.18, status: "RECEIVED", opsStatus: "NOT_SENT", note: "Việt kiều về thăm quê, cần hoá đơn VAT công ty" });
    const { inv } = mkInvoice(b, T(-8), { currency: "VND" });
    pay(b, { invoiceId: inv.id, date: T(-6), currency: "VND", amount: Math.round(b.landTourVN * 0.3 / 1000) * 1000, kind: "DEPOSIT", method: "Bank Transfer (cty)", accountId: acc("TK công ty VND") });
    Object.assign(b, { vatRequired: true, invoiceBuyerName: "Công ty TNHH Mẫu Minh Trần", invoiceTaxCode: "0100000001", invoiceAddress: "1 Đường Ví Dụ, Hà Nội", invoiceEmail: "ketoan@example.com" });
  }
  // C5. Khởi hành sau 2 ngày — còn dịch vụ chưa xác nhận, NCC cọc quá hạn
  {
    const { b, services } = mkTrip({ name: "Mr. Carlos Garcia", nationality: "Spain", phone: "+34 612 345 678", email: "garcia.family@example.com", sales: U.sales2, ops: U.ops1, source: "FB Ads", received: -35, closed: -25, start: 2, adults: 2, plan: NORTH_7, margin: 0.21, status: "RECEIVED", opsStatus: "IN_PROGRESS", svcStatus: ["BOOKED", "BOOKED", "BOOKED", "PENDING", "BOOKED", "REQUESTED", "PENDING", "BOOKED", "BOOKED", "ON_HOLD", "BOOKED"] });
    const { inv, deposit } = mkInvoice(b, T(-25));
    usd(b, inv.id, T(-23), deposit, "DEPOSIT", "Wise", "Wise", { fee: Math.round(deposit * rate * 0.006) });
    const cruise = services.find((s) => s.status === "ON_HOLD")!;
    Object.assign(cruise, { holdUntil: T(0), depositDue: T(-1), supplierNote: "Giữ 1 cabin tới hôm nay, cần cọc 50%" });
    paySupplier(services.filter((s) => s.category === "HOTEL" && s.status === "BOOKED"), T(-10), "TK công ty VND", 0.3, { note: "Cọc 30%", createdById: U.ops1.id });
    assign(b, guides[0].id, drivers[0].id);
    db.opsLogs.push({ id: id("log"), bookingId: b.id, date: T(-1), content: "Nhắc NCC xác nhận guide + vé cáp treo, khách bay sau 2 ngày", byId: U.ops1.id });
    db.internalNotes.push({ id: id("note"), bookingId: b.id, requestId: b.requestId, authorId: U.ops1.id, body: "Du thuyền đang giữ chỗ tới hôm nay — sales nhắc khách chốt phòng giúp", createdAt: at(T(-1), "03:00") });
  }
  // C6. Đang đi tour hôm nay — guide được tạm ứng, sẽ thu hộ phần còn lại
  {
    const { b } = mkTrip({ name: "Ms. Emily Davis", nationality: "United States", phone: "+1 212 555 0175", email: "emily.davis@example.com", sales: U.sales3, ops: U.ops2, source: "Website", received: -50, closed: -40, start: -2, adults: 3, plan: CENTRAL_5, margin: 0.23, status: "RECEIVED", opsStatus: "IN_PROGRESS" });
    const { inv, deposit } = mkInvoice(b, T(-40));
    usd(b, inv.id, T(-38), deposit, "DEPOSIT", "OnePay", "OnePay", { fee: Math.round(deposit * rate * 0.025) });
    assign(b, centralGuide.id, centralDriver.id);
    ledger(b, centralGuide.id, "ADVANCE", 6_000_000, T(-3), "Tạm ứng vé tham quan + ăn trưa", "Tiền mặt văn phòng");
    ledger(b, centralGuide.id, "SPEND", 1_440_000, T(-1), "Vé phố cổ Hội An");
    Object.assign(b, { finalConfirmationAt: at(T(-5)) });
  }
  // C7. Vừa kết thúc — khách còn nợ balance, NCC chưa trả hết, chưa lập quyết toán
  {
    const { b, services } = mkTrip({ name: "Mr. William Clark", nationality: "Australia", phone: "+61 400 333 444", email: "william.clark@example.com", sales: U.sales2, ops: U.ops1, source: "Fanpage", received: -45, closed: -35, start: -9, adults: 2, plan: NORTH_7, margin: 0.2, status: "RECEIVED", opsStatus: "IN_PROGRESS" });
    const { inv, deposit } = mkInvoice(b, T(-35));
    usd(b, inv.id, T(-33), deposit, "DEPOSIT", "Wise", "Wise");
    paySupplier(services.slice(0, 4), T(-12), "TK công ty VND");
    paySupplier(services.slice(4, 6), T(-7), "TK công ty VND", 0.5, { note: "Cọc 50%" });
    assign(b, guides[1].id, drivers[1].id);
    ledger(b, guides[1].id, "ADVANCE", 4_000_000, T(-10), "Tạm ứng chi phí trên đường", "Tiền mặt văn phòng");
    ledger(b, guides[1].id, "SPEND", 3_200_000, T(-5), "Ăn trưa + nước + vé");
    ledger(b, guides[1].id, "RETURN", 800_000, T(-3), "Nộp lại tiền thừa", "Tiền mặt văn phòng");
    db.opsLogs.push({ id: id("log"), bookingId: b.id, date: T(-4), content: "Tour kết thúc, khách hài lòng. Còn chờ khách chuyển balance.", byId: U.ops1.id });
  }
  // C8. Kết thúc ~3 tuần trước — thu đủ (guide thu hộ balance + nộp lại), trả NCC đủ (trả gộp), phát sinh, chờ duyệt quyết toán
  const batch = id("batch");
  let c8: OpsService[] = [];
  {
    const { b, services } = mkTrip({ name: "Mrs. Isabella Moore", nationality: "United Kingdom", phone: "+44 7700 900321", email: "isabella.moore@example.com", sales: U.salesManager, ops: U.ops2, source: "Email", received: -70, closed: -55, start: -26, adults: 2, children: 2, plan: NORTH_4, margin: 0.22, status: "DONE", opsStatus: "COMPLETED" });
    c8 = services;
    const { inv, deposit } = mkInvoice(b, T(-55));
    usd(b, inv.id, T(-53), deposit, "DEPOSIT", "Wise", "Wise", { fee: Math.round(deposit * rate * 0.006) });
    const balanceVnd = b.landTourVN - Math.round(deposit * rate);
    assign(b, guides[0].id, drivers[0].id);
    pay(b, { invoiceId: inv.id, date: T(-26), currency: "VND", amount: balanceVnd, kind: "BALANCE", method: "Tiền mặt", collectedByResourceId: guides[0].id, note: "Guide thu hộ ngày đến" });
    ledger(b, guides[0].id, "RETURN", balanceVnd, T(-21), "Nộp tiền khách thu hộ", "Tiền mặt văn phòng");
    db.adjustments.push({ id: id("adj"), bookingId: b.id, kind: "EXTRA", amount: 1_500_000, date: T(-24), reason: "Thêm bánh sinh nhật + trang trí phòng", createdById: U.ops2.id });
    pay(b, { invoiceId: inv.id, date: T(-24), currency: "VND", amount: 1_500_000, kind: "BALANCE", method: "Tiền mặt", accountId: acc("Tiền mặt văn phòng"), collectedByUserId: U.ops2.id, note: "Phát sinh bánh sinh nhật" });
    for (const s of services) Object.assign(s, { vat: "VAT", invoiceNo: `HD${String(1000 + db.services.indexOf(s)).slice(-4)}`, invoiceReceivedAt: T(-15), invoiceAmount: s.unitPrice * s.quantity, invoiceVatAmount: Math.round((s.unitPrice * s.quantity) / 11) });
    db.salesInvoices.push({ id: id("sinv"), bookingId: b.id, invoiceNo: "0000123", invoiceDate: T(-18), amount: b.landTourVN + 1_500_000, vatRate: 8, vatAmount: Math.round(((b.landTourVN + 1_500_000) / 1.08) * 0.08), createdById: U.accountant.id });
    Object.assign(b, { vatRequired: true, invoiceBuyerName: "Isabella Moore", invoiceEmail: "isabella.moore@example.com" });
    settle(b, "SUBMITTED", U.ops2);
  }
  // C9. Kết thúc tháng trước — quyết toán đã duyệt (cùng đợt trả gộp với C8 cho du thuyền)
  {
    const { b, services } = mkTrip({ name: "Mr. Thomas Müller", nationality: "Germany", phone: "+49 160 9876 5432", email: "thomas.mueller@example.com", sales: U.sales3, ops: U.ops1, source: "Tripadvisor", received: off(monthDay(1, 1)) - 40, closed: off(monthDay(1, 1)) - 30, start: off(monthDay(1, 8)), adults: 2, plan: NORTH_4, margin: 0.24, status: "DONE", opsStatus: "COMPLETED" });
    const { inv, deposit, remaining } = mkInvoice(b, b.closedAt);
    usd(b, inv.id, addDays(b.closedAt, 2), deposit, "DEPOSIT", "Wise", "Wise");
    usd(b, inv.id, b.startDate, remaining, "BALANCE", "Tiền mặt USD", "TK công ty USD");
    const cruise = [...services.filter((s) => s.description.startsWith("Du thuyền")), ...c8.filter((s) => s.description.startsWith("Du thuyền"))];
    paySupplier(cruise, addDays(b.endDate, 5), "TK công ty VND", 1, { note: "Trả gộp du thuyền 2 đoàn", batchId: batch, createdById: U.accountant.id });
    paySupplier(services.filter((s) => !s.description.startsWith("Du thuyền")), addDays(b.endDate, 4), "TK công ty VND");
    paySupplier(c8.filter((s) => !s.description.startsWith("Du thuyền")), T(-20), "TK công ty VND");
    assign(b, guides[1].id, drivers[0].id);
    settle(b, "APPROVED", U.accountant);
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
    db.adjustments.push({ id: id("adj"), bookingId: b.id, kind: "CANCEL_FEE", amount: keep, date: T(-5), reason: "Khách huỷ do việc gia đình — giữ 40% tiền cọc theo điều khoản", createdById: U.sales3.id });
    pay(b, { invoiceId: inv.id, date: T(-3), currency: "USD", originalAmount: Math.round(deposit * 0.6), fxRate: rate, amount: dep.amount - keep, kind: "REFUND", method: "Wise", accountId: acc("Wise"), note: "Hoàn 60% cọc" });
    db.opsLogs.push({ id: id("log"), bookingId: b.id, date: T(-5), content: "Khách huỷ tour — đã báo huỷ toàn bộ NCC, khách sạn thu phí huỷ 1 đêm", byId: U.ops2.id });
  }
  // C11. Đoàn B2B 20 khách — 2 sales (chính + hỗ trợ), invoice VND, cần VAT
  {
    const { b } = mkTrip({ name: "Sunrise Travel Co. (group)", nationality: "Korea", phone: "+82 10 1234 5678", email: "ops@sunrise-travel.example", sales: U.salesManager, support: U.sales2, ops: U.ops1, source: "B2B", received: -30, closed: -20, start: 18, adults: 20, plan: NORTH_4, margin: 0.13, status: "RECEIVED", opsStatus: "IN_PROGRESS", note: "Đoàn công ty, 1 FOC trưởng đoàn" });
    const { inv } = mkInvoice(b, T(-20), { currency: "VND" });
    pay(b, { invoiceId: inv.id, date: T(-15), currency: "VND", amount: Math.round(b.landTourVN * 0.5 / 1000) * 1000, kind: "DEPOSIT", method: "Bank Transfer (cty)", accountId: acc("TK công ty VND") });
    Object.assign(b, { vatRequired: true, invoiceBuyerName: "Sunrise Travel Co., Ltd", invoiceTaxCode: "1234567890", invoiceAddress: "Seoul, Korea", invoiceEmail: "account@sunrise-travel.example" });
  }
  // C12. Booking cũ import từ sheet — không có request, chi phí là 1 dòng tổng, đã quyết toán trên sổ cũ
  {
    const start = monthDay(5, 10);
    const b: Booking = {
      id: id("bkg"), code: buildTourCode({ start, tag: salesTag(U.sales2), name: "Mr. Peter Novak", days: 5, pax: 2 }), salesId: U.sales2.id, customerName: "Mr. Peter Novak",
      nationality: "Czech Republic", adults: 2, children: 0, closedAt: addDays(start, -40), startDate: start, endDate: addDays(start, 4), status: "DONE",
      landTourVN: 42_000_000, landTourIntl: 0, airfare: 0, opsStatus: "COMPLETED", opsCompletedAt: addDays(start, 6), settlementStatus: "APPROVED", settlementLegacy: true, settlementNote: "Quyết toán trên sổ cũ",
    };
    db.bookings.push(b);
    db.services.push({ id: id("svc"), bookingId: b.id, category: "OTHER", description: IMPORT_COST_DESCRIPTION, unitPrice: 33_600_000, quantity: 1, status: "BOOKED" });
    pay(b, { date: addDays(start, -38), currency: "VND", amount: 12_600_000, kind: "DEPOSIT", method: "Bank Transfer (cá nhân)" });
    pay(b, { date: start, currency: "VND", amount: 29_400_000, kind: "BALANCE", method: "Tiền mặt" });
  }
  // C13. Margin thấp (dưới mức tối thiểu) — cảnh báo
  mkTrip({ name: "Mr. Arjun Patel", nationality: "India", phone: "+91 98765 43210", email: "arjun.patel@example.com", sales: U.sales3, ops: U.ops2, source: "Email", received: -25, closed: -14, start: 30, adults: 4, plan: NORTH_7, margin: 0.08, status: "PENDING", opsStatus: "IN_PROGRESS" });
  // C14. Margin cao bất thường khi đang điều (thiếu chi phí?) — cảnh báo
  {
    const { b, services } = mkTrip({ name: "Ms. Sophie Dubois", nationality: "France", phone: "+33 6 12 34 56 78", email: "sophie.dubois@example.com", sales: U.sales2, ops: U.ops1, source: "Website", received: -28, closed: -16, start: 12, adults: 2, plan: NORTH_4, margin: 0.25, status: "RECEIVED", opsStatus: "IN_PROGRESS" });
    db.services.splice(db.services.indexOf(services[4]), 1); // chưa nhập du thuyền → lãi đang cao
    const { inv, deposit } = mkInvoice(b, T(-16));
    usd(b, inv.id, T(-14), deposit, "DEPOSIT", "9pay", "9Pay");
  }
  // E. Rải các tháng trước: tour đã xong, thu đủ, trả NCC đủ, quyết toán đã duyệt (để báo cáo tháng / hoa hồng / KPI có số)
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
    const { b, services } = mkTrip({ name, nationality: nat, phone, email: `${name.split(" ").at(-1)!.toLowerCase()}@example.com`, sales, ops, source: ["Website", "FB Ads", "Tripadvisor", "Khách cũ"][i % 4], received: start - 50, closed: start - 35, start, adults, plan: i % 2 ? CENTRAL_5 : NORTH_4, margin: 0.18 + (i % 3) * 0.03, status: "DONE", opsStatus: "COMPLETED" });
    const { inv, deposit, remaining } = mkInvoice(b, b.closedAt);
    usd(b, inv.id, addDays(b.closedAt, 2), deposit, "DEPOSIT", i % 2 ? "OnePay" : "Wise", i % 2 ? "OnePay" : "Wise", { fee: Math.round(deposit * rate * (i % 2 ? 0.025 : 0.006)) });
    usd(b, inv.id, b.startDate, remaining, "BALANCE", "Tiền mặt USD", "TK công ty USD");
    paySupplier(services, addDays(b.endDate, 5 + i), "TK công ty VND");
    for (const s of services) if (i % 3 !== 2) Object.assign(s, { vat: "VAT", invoiceNo: `HD${7000 + db.services.indexOf(s)}`, invoiceReceivedAt: addDays(b.endDate, 10) });
    settle(b, "APPROVED", U.accountant);
  });

  // ---------- F. Kế toán: số dư đầu kỳ, chuyển quỹ, khoá sổ, chụp số liệu quyết toán ----------
  const opening = monthDay(6, 1);
  for (const [name, amount] of [["Tiền mặt văn phòng", 80_000_000], ["TK công ty VND", 350_000_000], ["TK công ty USD", 125_000_000], ["Wise", 60_000_000]] as const) {
    db.finEntries.push({ id: id("fe"), accountId: acc(name), date: opening, kind: "OPENING", amount, note: "Số dư đầu kỳ (mẫu)", createdById: U.accountant.id });
  }
  const transfer = id("trf");
  db.finEntries.push(
    { id: id("fe"), accountId: acc("Wise"), date: monthDay(1, 20), kind: "TRANSFER", amount: -80_000_000, transferId: transfer, note: "Rút Wise về TK công ty", createdById: U.accountant.id },
    { id: id("fe"), accountId: acc("TK công ty VND"), date: monthDay(1, 20), kind: "TRANSFER", amount: 79_200_000, transferId: transfer, note: "Rút Wise về TK công ty", createdById: U.accountant.id },
    { id: id("fe"), accountId: acc("TK công ty VND"), date: monthDay(1, 20), kind: "BANK_FEE", amount: -800_000, note: "Phí rút Wise", createdById: U.accountant.id },
  );
  db.finStatements.push({ id: id("fst"), accountId: acc("TK công ty VND"), date: monthDay(1, 28), balance: 0, note: "Sao kê cuối tháng (mẫu)" });
  db.finPeriods.push({ id: id("per"), month: monthDay(3, 1).slice(0, 7), lockedAt: at(monthDay(2, 5)), lockedById: U.accountant.id, note: "Đã chốt với kế toán thuê ngoài" });
  for (const b of db.bookings.filter((x) => x.settlementStatus === "APPROVED" && !x.settlementLegacy)) {
    const f = settlementFigures({
      booking: b, services: db.services.filter((s) => s.bookingId === b.id), payments: db.payments.filter((p) => p.bookingId === b.id), supplierPayments: db.supplierPayments,
      adjustments: db.adjustments.filter((a) => a.bookingId === b.id), ledger: db.guideLedger.filter((g) => g.bookingId === b.id), budget: db.budgets.find((x) => x.bookingId === b.id),
    });
    b.settlementSnapshot = settlementSnapshot(f, b.settledAt!);
  }

  // Thông báo cho các vai trò
  const firstOpen = db.bookings.find((b) => b.opsOwnerId === U.ops1.id && b.opsStatus === "IN_PROGRESS");
  if (firstOpen) db.seedNotifications!.push({ id: id("ntf"), userId: U.ops1.id, actorId: firstOpen.salesId, kind: "OPS_ASSIGNED", bookingId: firstOpen.id, requestId: firstOpen.requestId, text: `Booking mới gửi điều hành: ${firstOpen.code}`, createdAt: at(firstOpen.sentToOpsAt ?? T(-1), "03:00") });
}
