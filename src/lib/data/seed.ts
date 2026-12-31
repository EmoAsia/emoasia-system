/**
 * Dữ liệu GIẢ cho bản demo / chạy local (không có thông tin khách / nhân viên thật).
 * Chuyến đi mẫu chính (Ms. Emma Carter, đứng đầu danh sách) đi trọn quy trình:
 * request (nguồn, follow-up) → báo giá RV1/RV2 có lịch trình → khách xác nhận qua link → chốt booking từ báo giá
 * → lịch thanh toán, nhận cọc, invoice gửi khách → gửi điều hành (người phụ trách, cut-off, lưu ý) → dịch vụ NCC
 * (đã xác nhận / đã gửi yêu cầu / NCC giữ chỗ / chờ), guide & tài xế, danh sách đoàn + xếp phòng → ghi chú, thông báo.
 * Ngày tương đối so với hôm nay để bản demo luôn "đang diễn ra".
 * Các case khác (người dùng theo vai trò, request / booking ở mọi chặng, tiền, kế toán): seed-cases.ts.
 */
import { buildTourCode, nextBookingNo, salesTag } from "../domain/code";
import { DEFAULT_KPI_TIERS } from "../domain/commission";
import { phoneKey } from "../domain/customer";
import type { MessageLog, MessageTemplate } from "../domain/message";
import { PRODUCT_TO_SERVICE, type Product, type ProductPrice, type Supplier, type SupplierProduct } from "../domain/catalog";
import { seedCatalog } from "./seed-catalog";
import { demoItinerary } from "./seed-quotes";
import { EDITED_INVOICE_CUSTOMER, seedCases } from "./seed-cases";
import { bookingPricesFromQuote, quoteTotals, type Quote, type QuoteDay, type QuoteLine } from "../domain/quote";
import type { ContentBlock, QuoteBlock } from "../domain/program";
import type { SupplierRequest } from "../domain/ops";
import type { Flight } from "../domain/flights";
import type { Assignment, Resource } from "../domain/resources";
import { addDays, todayISO } from "../domain/dates";
import { computeInvoice, defaultInstallments, defaultInvoiceLines, invoiceNumber, invoiceTotals, type CustomerInvoice } from "../domain/invoice";
import { invoiceDocData } from "../invoice-view";
import type { FinAccount, FinCategory, FinTxn } from "../domain/finance/types";
import type {
  Booking, Customer, DocumentLink, FollowUp, InternalNote, KpiTier, Lead, OpsLog, OpsService, Payment, ServiceStatus, Settings,
  SupplierPayment, Traveller, User,
} from "../domain/types";

/** Thông báo mẫu nạp kèm dữ liệu demo */
export interface SeedNotification {
  id: string;
  userId: string;
  actorId?: string;
  kind: "QUOTE_VIEWED" | "QUOTE_CONFIRMED" | "SUPPLIER_REPLY" | "BOOKING_CHANGED" | "OPS_ASSIGNED";
  requestId?: string;
  bookingId?: string;
  quoteId?: string;
  text?: string;
  createdAt: string;
}

/** Token cố định cho link demo (24 ký tự a-zA-Z2-9) — chỉ dữ liệu giả */
export const DEMO_TOKENS = {
  quoteRv1: "DemoTripLinkAbcdefgh2345",
  confirmedTrip: "DemoConfirmedTripAbcd234",
  invoice: "DemoInvoiceLinkAbcdef234",
  voucher: "DemoVoucherLinkAbcdef234",
  guide: "DemoGuideSheetAbcdefg234",
  supplier: (i: number) => `DemoSupplier${"ABCDEFGHJKLMNPQR"[i % 16]}xyzwvutsr23`,
};

export interface DB {
  users: User[];
  requests: Lead[];
  followUps: FollowUp[];
  documents: DocumentLink[];
  bookings: Booking[];
  payments: Payment[];
  travellers: Traveller[];
  flights: Flight[];
  services: OpsService[];
  supplierPayments: SupplierPayment[];
  opsLogs: OpsLog[];
  internalNotes: InternalNote[];
  customers: Customer[];
  /** Sinh từ invoice khi đọc (repo) — seed để trống */
  messageTemplates: MessageTemplate[];
  messageLogs: MessageLog[];
  suppliers: Supplier[];
  products: Product[];
  productPrices: ProductPrice[];
  supplierProducts: SupplierProduct[];
  quotes: Quote[];
  quoteDays: QuoteDay[];
  quoteLines: QuoteLine[];
  contentBlocks: ContentBlock[];
  quoteBlocks: QuoteBlock[];
  supplierRequests: SupplierRequest[];
  resources: Resource[];
  assignments: Assignment[];
  kpiTiers: KpiTier[];
  /** Invoice thanh toán gửi khách */
  customerInvoices: CustomerInvoice[];
  /**
   * Giao dịch tiền (fin_txn). Khi đọc từ DB: mọi giao dịch, `payments` / `supplierPayments` suy ra từ đây.
   * Trong seed: chỉ các giao dịch khác (chi công ty, chuyển quỹ, guide…) — seed-db ghi thêm payments / supplierPayments vào fin_txn.
   */
  finTxns: FinTxn[];
  finAccounts: FinAccount[];
  finCategories: FinCategory[];
  settings: Settings;
  /** Chỉ dùng khi nạp dữ liệu mẫu (thông báo demo) */
  seedNotifications?: SeedNotification[];
}

const ADMIN: User = {
  id: "u_admin", name: "Admin EmoAsia", email: "admin@emoasiatravel.com", role: "ADMIN", codeTag: "AD", salesCode: "admin",
  // Demo: quản trị kiêm sales + điều hành để 1 tài khoản đi được trọn quy trình
  teams: ["IT", "SALES", "OPS"],
  rateSolo: 0.08, ratePairMain: 0.05, ratePairSub: 0.03, kpiTarget: 120_000_000, loginMethods: ["google", "password"], active: true,
};

const SETTINGS: Settings = {
  usdRate: 25_500,
  highMarginThreshold: 40,
  minMarginB2C: 17,
  minMarginGroup10: 15,
  minMarginGroup20: 12,
  requestSources: ["FB Ads", "Fanpage", "Whatsapp", "Website", "Email", "Tripadvisor", "Giới thiệu", "Khách cũ", "B2B"],
  depositPercent: 30,
  childPct: 50,
  childFrom: 4,
  adultFrom: 10,
  childAirPct: 100,
  features: { quotes: true, chatReply: true, finance: true, emailSend: true, passportScan: true, tasks: true, aiAssist: true, aiQuote: true },
  companyName: "EMOASIA TRAVEL",
  companyAddress: "31 Khuc Hao, Danang, Vietnam",
  companyBranch: "63 Co Linh, Thach Ban, Hanoi, Vietnam",
  companyPhone: "(+84) 089 621 2988",
  companyEmail: "sales@emoasiatravel.com",
  companyWebsite: "www.emoasiatravel.com",
  invoicePaymentInfo: "Bank transfer: [Demo bank account — replace in Settings]\nOnline card payment (OnePay) / Wise: link sent by your sales consultant\nPlease include the booking code in the transfer note.",
  paymentFees: [{ method: "OnePay", pct: 3.5, fixed: 0 }],
  invoiceFeeMethod: "OnePay",
  paymentMethods: ["OnePay", "Wise", "9pay", "Western Union", "Bank Transfer (cty)", "Bank Transfer (cá nhân)", "Tiền mặt", "PayPal"],
  fundHolders: ["Công ty", "Kế toán", "Thủ quỹ"],
};

const at = (d: string, hm = "09:00") => `${d}T${hm}:00.000Z`;

export function createSeed(today = todayISO()): DB {
  let n = 0;
  const id = (p: string) => `${p}_${(++n).toString(36).padStart(4, "0")}`;
  const db: DB = {
    users: [{ ...ADMIN }],
    requests: [], followUps: [], documents: [], bookings: [], payments: [], travellers: [], flights: [], services: [],
    supplierPayments: [], opsLogs: [], internalNotes: [], customers: [], messageTemplates: [], messageLogs: [], suppliers: [], products: [], productPrices: [], supplierProducts: [], quotes: [], quoteDays: [], quoteLines: [], contentBlocks: [], quoteBlocks: [], supplierRequests: [], resources: [], assignments: [],
    customerInvoices: [],
    finTxns: [],
    finAccounts: [],
    finCategories: [],
    kpiTiers: DEFAULT_KPI_TIERS.map((t) => ({ ...t })), settings: { ...SETTINGS }, seedNotifications: [],
  };
  const me = ADMIN.id;

  // ---------- Danh mục & giá, quỹ, guide / tài xế (dữ liệu nền) ----------
  Object.assign(db, seedCatalog(id, Number(today.slice(0, 4))));
  const R = (kind: "GUIDE" | "DRIVER", name: string, extra: Partial<Resource> = {}): Resource => ({ id: id("res"), kind, name, active: true, ...extra });
  db.resources.push(
    R("GUIDE", "Nguyễn Văn Bình", { phone: "0900 111 001", region: "NORTH", languages: "English", dailyRate: 800_000 }),
    R("GUIDE", "Trần Thị Hoa", { phone: "0900 111 002", region: "NORTH", languages: "English, French", dailyRate: 900_000 }),
    R("DRIVER", "Phạm Văn Tuấn", { phone: "0900 222 001", region: "NORTH", vehicle: "Ford Transit 16 chỗ" }),
    R("DRIVER", "Đỗ Văn Nam", { phone: "0900 222 002", region: "NORTH", vehicle: "Toyota Innova 7 chỗ" }),
  );

  // ---------- Khách + request ----------
  const name = "Ms. Emma Carter";
  const start = addDays(today, 10);
  const pax = 4;
  const received = addDays(today, -21);
  const customer: Customer = { id: id("cus"), name, phone: "+61 412 555 018", phoneKey: phoneKey("+61 412 555 018"), email: "emma.carter@example.com", nationality: "Australia", note: "Kỷ niệm ngày cưới tháng 5; chồng dị ứng hải sản có vỏ" };
  db.customers.push(customer);
  const code = buildTourCode({ start, tag: salesTag(ADMIN), name, days: 4, pax });
  const lead: Lead = {
    id: id("req"), code, salesId: me, customerId: customer.id, customerName: name, phone: customer.phone, email: customer.email, nationality: "Australia",
    refPackage: "4D3N", travelStart: start, receivedAt: received, pax, days: 4, customerNotes: "Hanoi - Ninh Binh - Lan Ha Bay",
    source: "Website",
    status: "WON", quoteSentAt: addDays(received, 1), legacySource: "2026",
  };
  db.requests.push(lead);
  db.followUps.push(
    { id: id("fu"), requestId: lead.id, date: addDays(received, 1), feedback: "Gửi báo giá RV1 qua link chương trình", byId: me },
    { id: id("fu"), requestId: lead.id, date: addDays(received, 4), feedback: "Khách thích lịch trình, muốn bỏ tour ghép Ninh Bình để đi riêng, hỏi chính sách trẻ em", byId: me },
    { id: id("fu"), requestId: lead.id, date: addDays(received, 6), feedback: "Gửi RV2 (bỏ tour ghép). Khách hẹn trả lời cuối tuần", byId: me },
  );

  // ---------- Báo giá RV1 (đã gửi, khách xem) + RV2 (khách xác nhận qua link) ----------
  const it = demoItinerary(db, start, { adults: 2, children: 2, childPct: 50 });
  // Gia đình 2 người lớn + 2 trẻ em (trả 50%, ngủ chung); cộng lời land tour 22% (trên mức tối thiểu 17%)
  const head = { ...it.head, marginLand: 22 };
  const { days, lines } = it;
  const mkQuote = (rev: 1 | 2, ls: Omit<QuoteLine, "id" | "quoteId">[], extra: Partial<Quote>) => {
    const qid = id("quo");
    const t = quoteTotals(head, ls as QuoteLine[]);
    const q: Quote = {
      id: qid, requestId: lead.id, revision: rev, status: "SENT", title: "4D Hanoi – Ninh Binh – Lan Ha Bay", startDate: start, ...head,
      totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd,
      createdById: me, createdAt: at(start), updatedAt: at(start), introEn: "Thank you for choosing EmoAsia Travel. Here is a tailor-made itinerary for your family — we are happy to adjust anything you like.",
      validUntil: addDays(today, 14), ...extra,
    };
    db.quotes.push(q);
    db.quoteDays.push(...days.map((d) => ({ ...d, id: id("qd"), quoteId: qid })));
    const qLines = ls.map((l) => ({ ...l, id: id("ql"), quoteId: qid }) as QuoteLine);
    db.quoteLines.push(...qLines);
    return { q, qLines };
  };
  const rv1Sent = addDays(received, 1);
  mkQuote(1, lines, {
    status: "DECLINED", sentAt: at(rv1Sent), createdAt: at(received, "08:00"), updatedAt: at(rv1Sent), shareToken: DEMO_TOKENS.quoteRv1,
    viewCount: 3, firstViewedAt: at(rv1Sent, "13:20"), lastViewedAt: at(addDays(rv1Sent, 2), "07:45"),
  });
  const rv2Sent = addDays(received, 6);
  const confirmed = addDays(today, -12);
  const { q: rv2, qLines } = mkQuote(2, lines.filter((l) => !l.name.startsWith("Tour ghép")), {
    status: "ACCEPTED", sentAt: at(rv2Sent), createdAt: at(rv2Sent, "02:00"), updatedAt: at(confirmed), shareToken: DEMO_TOKENS.confirmedTrip,
    viewCount: 6, firstViewedAt: at(rv2Sent, "12:05"), lastViewedAt: at(confirmed, "08:30"),
    customerConfirmedAt: at(confirmed, "08:32"), customerConfirmName: "Emma Carter",
    customerConfirmNote: "Looks great! Our daughter is vegetarian — please arrange meals accordingly. It is my husband's birthday on day 3.",
  });
  db.seedNotifications!.push(
    { id: id("ntf"), userId: me, kind: "QUOTE_VIEWED", requestId: lead.id, quoteId: rv2.id, createdAt: at(rv2Sent, "12:05") },
    { id: id("ntf"), userId: me, kind: "QUOTE_CONFIRMED", requestId: lead.id, quoteId: rv2.id, createdAt: at(confirmed, "08:32") },
  );

  // ---------- Booking chốt từ báo giá RV2 ----------
  const price = bookingPricesFromQuote(head, qLines);
  const b: Booking = {
    id: id("bkg"), bookingNo: nextBookingNo(db.bookings.map((x) => x.bookingNo), start), code, requestId: lead.id, acceptedQuoteId: rv2.id, salesId: me, customerName: name, phone: customer.phone, email: customer.email,
    nationality: "Australia", adults: 2, children: 2, closedAt: confirmed, startDate: start, endDate: addDays(start, days.length - 1),
    status: "ACTIVE", landTourVN: price.landTourVN, landTourIntl: price.landTourIntl, airfare: price.airfare,
    note: "Hanoi - Ninh Binh - Lan Ha Bay", opsStatus: "IN_PROGRESS", sentToOpsAt: addDays(confirmed, 1), opsOwnerId: me, bkkStatus: "Booking",
    cutOffDate: addDays(today, 3),
    flightsInfo: "Cả nhà đi chung 1 PNR, 4 kiện hành lý ký gửi",
    visaInfo: "Hộ chiếu Úc — khách tự làm e-visa",
    dietary: "1 khách ăn chay (con gái 8 tuổi)",
    otherNotes: "Sinh nhật chồng khách ngày 3 — chuẩn bị bánh kem trên du thuyền",
  };
  db.bookings.push(b);
  lead.bookingId = b.id;
  db.documents.push({ id: id("doc"), bookingId: b.id, kind: "OTHER", label: "Vé máy bay khách gửi", url: "https://drive.google.com/file/d/demo", createdAt: addDays(confirmed, 2) });
  db.seedNotifications!.push({ id: id("ntf"), userId: me, actorId: me, kind: "OPS_ASSIGNED", bookingId: b.id, requestId: lead.id, text: `Booking mới gửi điều hành: ${code} — ${name}, đến ${start.split("-").reverse().join("/")}`, createdAt: at(b.sentToOpsAt!, "03:00") });

  // Invoice gửi khách (đòi cọc) — đã gửi, khách đã mở; đợt cọc tự tính, phần còn lại vào ngày đến
  const inv1: CustomerInvoice = {
    id: id("inv"), bookingId: b.id, invoiceNo: invoiceNumber(b.bookingNo, 1), issuedDate: confirmed, currency: "USD", fxRate: SETTINGS.usdRate,
    lines: defaultInvoiceLines(b, SETTINGS.usdRate, "USD", { childPct: 50 }), depositLandPct: 30, depositOtherPct: 100,
    installments: defaultInstallments(confirmed, start), adjustments: [], docMode: "INVOICE", versions: [],
    notes: "Prices include all services as per the confirmed program (RV2).", status: "SENT", token: DEMO_TOKENS.invoice, sentAt: at(confirmed, "04:00"),
    viewCount: 2, firstViewedAt: at(confirmed, "11:10"), lastViewedAt: at(addDays(confirmed, 1), "06:20"), createdById: me,
  };
  db.customerInvoices.push(inv1);

  // Đã nhận đủ cọc (Wise, USD) theo invoice INV1
  const depositUsd = invoiceTotals(inv1).totalDeposit;
  const deposit = depositUsd * SETTINGS.usdRate;
  db.payments.push({
    id: id("pay"), bookingId: b.id, invoiceId: inv1.id, date: addDays(confirmed, 1), amount: deposit, currency: "USD", originalAmount: depositUsd, fxRate: SETTINGS.usdRate,
    method: "Wise", kind: "DEPOSIT", note: "Cọc theo invoice INV1",
  });

  db.messageLogs.push(
    { id: id("msg"), requestId: lead.id, bookingId: b.id, userId: me, channel: "WHATSAPP", body: `Dear Emma, please find your invoice ${invoiceNumber(b.bookingNo, 1)} for booking ${b.bookingNo}. Deposit due: 30% of the land tour.`, createdAt: at(confirmed, "04:01") },
    { id: id("msg"), requestId: lead.id, userId: me, channel: "EMAIL", body: "Dear Emma, here is the updated itinerary RV2 without the Ninh Binh join-in tour.", createdAt: at(rv2Sent, "02:10") },
  );


  // ---------- Phiếu điều tour: dịch vụ sinh từ báo giá, nhiều trạng thái ----------
  const status: ServiceStatus[] = ["BOOKED", "BOOKED", "REQUESTED", "ON_HOLD", "BOOKED", "PENDING", "BOOKED", "BOOKED"];
  qLines.forEach((l, k) => {
    const prod = db.products.find((x) => x.id === l.productId);
    const sup = db.suppliers.find((x) => x.id === prod?.supplierId);
    const d = addDays(start, Math.max(0, (l.dayNo ?? 1) - 1));
    db.services.push({
      id: id("svc"), bookingId: b.id, quoteLineId: l.id, category: PRODUCT_TO_SERVICE[l.category], region: "Hà Nội", supplierName: sup?.name ?? prod?.name,
      description: l.name, date: d, checkOut: l.unit === "ROOM_NIGHT" ? addDays(d, l.times) : undefined,
      unitPrice: l.unitCost, quantity: l.quantity * l.times,
      status: status[k] ?? "PENDING", bookingRef: code.split("-").slice(0, 3).join("-"),
      confirmedAt: (status[k] ?? "PENDING") === "BOOKED" ? at(addDays(confirmed, 3)) : undefined,
    } as OpsService);
  });
  // Yêu cầu gửi NCC (link /s/…): 1 đã gửi chưa trả lời, 1 NCC giữ chỗ
  db.services.filter((s) => s.bookingId === b.id && (s.status === "REQUESTED" || s.status === "ON_HOLD")).forEach((s, i) => {
    const rid = id("sreq");
    const created = addDays(today, -2);
    const hold = s.status === "ON_HOLD";
    db.supplierRequests.push({
      id: rid, bookingId: b.id, supplierName: s.supplierName ?? "NCC", token: DEMO_TOKENS.supplier(i), channel: i ? "Zalo" : "Email",
      message: `Kính gửi ${s.supplierName},\nEmoAsia Travel xin đặt dịch vụ cho đoàn ${code} (${pax} khách):\n1. ${s.description} · ${s.date} · SL ${s.quantity}\nVui lòng xác nhận qua link. Cảm ơn!`,
      createdById: me, createdAt: at(created), viewedAt: at(created, "10:30"), respondedAt: hold ? at(addDays(created, 1), "08:15") : undefined,
    } as SupplierRequest);
    Object.assign(s, { supplierRequestId: rid, requestedAt: at(created) }, hold ? { holdUntil: addDays(today, 1), supplierNote: "Giữ 2 cabin tới hạn, vui lòng cọc 30% để xác nhận" } : {});
    if (hold) db.seedNotifications!.push({ id: id("ntf"), userId: me, kind: "SUPPLIER_REPLY", bookingId: b.id, text: `${s.supplierName} giữ chỗ cho ${code}`, createdAt: at(addDays(created, 1), "08:15") });
  });
  // Đã cọc 1 dịch vụ cho NCC
  const paidSvc = db.services.find((s) => s.bookingId === b.id && s.status === "BOOKED" && s.category === "HOTEL") ?? db.services.find((s) => s.bookingId === b.id && s.status === "BOOKED");
  if (paidSvc) db.supplierPayments.push({ id: id("sp"), opsServiceId: paidSvc.id, date: addDays(confirmed, 3), amount: Math.round(paidSvc.unitPrice * paidSvc.quantity * 0.5), method: "Chuyển khoản", note: "Cọc 50%" } as SupplierPayment);

  // Đoàn khách + xếp phòng
  const pp = [["CARTER EMMA", "F", "1985-04-12", "Tour leader"], ["CARTER JAMES", "M", `1983${addDays(start, 2).slice(4)}`], ["CARTER LILY", "F", "2014-06-21", "Ăn chay"], ["CARTER NOAH", "M", "2011-02-08"]];
  pp.forEach(([nm, sex, dob, note], i) =>
    db.travellers.push({ id: id("tr"), bookingId: b.id, name: nm, sex, dob, nationality: "Australia", passportNo: `PA${5_123_400 + i}`, room: i < 2 ? "R1 DBL" : "R2 TWN", note, visaStatus: "EVISA_SELF" } as Traveller),
  );
  // Chuyến bay (giờ địa phương, hư cấu)
  db.flights.push(
    { id: id("flt"), bookingId: b.id, direction: "ARRIVAL", flightNo: "VN782", depAirport: "SYD", arrAirport: "HAN", depDate: addDays(start, -1), depTime: "23:55", arrDate: start, arrTime: "06:55", travellerIds: [], bookedBy: "CUSTOMER", pnr: "DEMO7X" },
    { id: id("flt"), bookingId: b.id, direction: "DEPARTURE", flightNo: "VN783", depAirport: "HAN", arrAirport: "SYD", depDate: b.endDate, depTime: "21:35", arrDate: addDays(b.endDate, 1), arrTime: "09:45", travellerIds: [], bookedBy: "CUSTOMER", pnr: "DEMO7X" },
  );

  // Guide + tài xế
  db.assignments.push(
    { id: id("asg"), resourceId: db.resources[0].id, bookingId: b.id, dateFrom: start, dateTo: b.endDate },
    { id: id("asg"), resourceId: db.resources[3].id, bookingId: b.id, dateFrom: start, dateTo: b.endDate },
  );

  // Nhật ký điều hành + ghi chú nội bộ
  db.opsLogs.push(
    { id: id("log"), bookingId: b.id, date: b.sentToOpsAt!, content: `Sales gửi điều hành (${ADMIN.name}) · phụ trách: ${ADMIN.name}`, byId: me },
    { id: id("log"), bookingId: b.id, date: addDays(confirmed, 3), content: "Đã xác nhận khách sạn và xe đón sân bay", byId: me, manual: true },
    { id: id("log"), bookingId: b.id, date: addDays(today, -2), content: "Gửi yêu cầu đặt du thuyền + guide cho NCC", byId: me },
  );
  db.internalNotes.push(
    { id: id("note"), requestId: lead.id, authorId: me, body: "Gia đình 2 người lớn + 2 con (12 và 15 tuổi), muốn ngủ du thuyền 1 đêm", createdAt: at(received, "02:30") },
    { id: id("note"), requestId: lead.id, authorId: me, body: "Khách đi gia đình, ưu tiên du thuyền có phòng thông nhau cho 2 bé.", createdAt: at(addDays(received, 2), "03:15") },
    { id: id("note"), bookingId: b.id, requestId: lead.id, authorId: me, body: "Nhớ đặt bánh kem sinh nhật trên du thuyền ngày 3 và báo bếp 1 suất chay.", createdAt: at(addDays(today, -1), "02:40") },
  );

  // ---------- Thêm nhiều case: người dùng theo vai trò, request / booking ở mọi chặng, tiền, kế toán ----------
  seedCases(db, { id, today, adminId: me });
  seedInvoiceVersions(db);
  return db;
}

/** Invoice mẫu đã gửi khách: lưu bản v1 như lúc bấm gửi; một invoice sửa sau khi gửi */
function seedInvoiceVersions(db: DB) {
  for (const inv of db.customerInvoices.filter((x) => x.status === "SENT")) {
    const b = db.bookings.find((x) => x.id === inv.bookingId)!;
    const calc = computeInvoice(inv, { payments: [], arrival: b.startDate, today: inv.issuedDate });
    inv.versions = [{ n: 1, mode: "INVOICE", sentAt: inv.sentAt!, data: { ...invoiceDocData({ inv, calc }, b, inv.issuedDate), bookingCancelled: undefined } }];
  }
  const edited = db.customerInvoices.find((x) => x.bookingId === db.bookings.find((b) => b.customerName === EDITED_INVOICE_CUSTOMER)?.id);
  if (edited) edited.adjustments = [{ label: "Offered bank fee", amount: -12.5 }];
}
