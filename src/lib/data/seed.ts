/**
 * Dữ liệu GIẢ cho giai đoạn frontend-first. Không chứa thông tin khách/nhân viên thật.
 * Ngày được sinh tương đối so với hôm nay để dashboard luôn có số liệu "tháng này".
 */
import { buildTourCode, nameToken, salesTag } from "../domain/code";
import { DEFAULT_KPI_TIERS } from "../domain/commission";
import { phoneKey } from "../domain/customer";
import type { MessageLog, MessageTemplate } from "../domain/message";
import type { Product, ProductPrice, Supplier } from "../domain/catalog";
import { seedCatalog } from "./seed-catalog";
import { seedQuotes } from "./seed-quotes";
import { seedShowcase, type SeedNotification } from "./seed-showcase";
import { seedFinance } from "./seed-finance";
import type { Quote, QuoteDay, QuoteLine } from "../domain/quote";
import type { ContentBlock, QuoteBlock } from "../domain/program";
import type { SupplierRequest } from "../domain/ops";
import type { Assignment, Resource } from "../domain/resources";
import { addDays, todayISO } from "../domain/dates";
import { suggestSchedule } from "../domain/schedule";
import type {
  Booking, Customer, DocumentLink, FollowUp, InternalNote, KpiTier, PaymentDue, Lead, OpsLog, OpsService, Payment, RequestStatus, Settings,
  SupplierPayment, Team, Traveller, User,
} from "../domain/types";

import { defaultInvoiceLines, invoiceNumber, type CustomerInvoice } from "../domain/invoice";
import type { BookingAdjustment, BookingBudget, FinAccount, FinEntry, FinPeriod, FinStatement, GuideLedgerEntry, SalesInvoice } from "../domain/accounting";

export interface DB {
  users: User[];
  requests: Lead[];
  followUps: FollowUp[];
  documents: DocumentLink[];
  bookings: Booking[];
  payments: Payment[];
  travellers: Traveller[];
  services: OpsService[];
  supplierPayments: SupplierPayment[];
  opsLogs: OpsLog[];
  internalNotes: InternalNote[];
  customers: Customer[];
  paymentDues: PaymentDue[];
  messageTemplates: MessageTemplate[];
  messageLogs: MessageLog[];
  suppliers: Supplier[];
  products: Product[];
  productPrices: ProductPrice[];
  quotes: Quote[];
  quoteDays: QuoteDay[];
  quoteLines: QuoteLine[];
  contentBlocks: ContentBlock[];
  quoteBlocks: QuoteBlock[];
  supplierRequests: SupplierRequest[];
  resources: Resource[];
  assignments: Assignment[];
  kpiTiers: KpiTier[];
  // --- Kế toán (F1–F3) ---
  finAccounts: FinAccount[];
  guideLedger: GuideLedgerEntry[];
  budgets: BookingBudget[];
  adjustments: BookingAdjustment[];
  salesInvoices: SalesInvoice[];
  finPeriods: FinPeriod[];
  finEntries: FinEntry[];
  finStatements: FinStatement[];
  /** Invoice thanh toán gửi khách */
  customerInvoices: CustomerInvoice[];
  settings: Settings;
  /** Chỉ dùng khi nạp dữ liệu mẫu (thông báo demo) */
  seedNotifications?: SeedNotification[];
}

// PRNG cố định để dữ liệu giống nhau mỗi lần khởi động
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const sales = (id: string, name: string, salesCode: string, extra: Partial<User> = {}): Omit<User, "teams"> & { teams?: Team[] } => ({
  id, name, salesCode, email: `${salesCode.replace("_", "")}@emoasiatravel.com`, role: "SALES",
  rateSolo: 0.08, ratePairMain: 0.05, ratePairSub: 0.03, kpiTarget: 120_000_000, loginMethods: ["google"], active: true,
  ...extra,
});

const TEAMS_BY_ROLE: Partial<Record<User["role"], Team[]>> = {
  SALES: ["SALES"], SALES_MANAGER: ["SALES"], OPERATOR: ["OPS"], OPS_MANAGER: ["OPS"], ACCOUNTANT: ["ACCOUNTING"], MARKETING: ["MARKETING"], ADMIN: ["IT"],
  // Demo: quản lý kiêm điều hành (nhiều team)
  MANAGER: ["OPS"],
};

const USERS: (Omit<User, "teams"> & { teams?: Team[] })[] = [
  { id: "u_admin", name: "Admin EmoAsia", email: "admin@emoasiatravel.com", role: "ADMIN", rateSolo: 0, ratePairMain: 0, ratePairSub: 0, kpiTarget: 0, loginMethods: ["google", "password"], active: true },
  { id: "u_mgr", name: "Nguyễn Minh Anh", email: "manager@emoasiatravel.com", role: "MANAGER", rateSolo: 0, ratePairMain: 0, ratePairSub: 0, kpiTarget: 0, loginMethods: ["google"], active: true },
  { id: "u_sm", name: "Trần Thu Hà", email: "salesmanager@emoasiatravel.com", role: "SALES_MANAGER", rateSolo: 0, ratePairMain: 0, ratePairSub: 0, kpiTarget: 0, loginMethods: ["google"], active: true },
  sales("u_s2", "Phạm Thu Trang", "sales_2"),
  sales("u_s4", "Đỗ Thanh Mai", "sales_4"),
  sales("u_s5", "Vũ Hoài An", "sales_5"),
  sales("u_s7", "Lý Gia Hân", "sales_7"),
  sales("u_s8", "Mai Phương Linh", "sales_8", { email: "sales8.demo@gmail.com", loginMethods: ["password"] }),
  sales("u_ani", "Ravi Kumar (đối tác)", "sales_ani", { codeTag: "AN", rateSolo: 0.03, ratePairMain: 0, ratePairSub: 0, email: "partner.ravi@example.com", loginMethods: ["password"] }),
  { id: "u_om", name: "Hoàng Văn Điều", email: "om@emoasiatravel.com", role: "OPERATOR", rateSolo: 0, ratePairMain: 0, ratePairSub: 0, kpiTarget: 0, loginMethods: ["google"], active: true },
  { id: "u_mkt", name: "Bùi Khánh", email: "marketing@emoasiatravel.com", role: "MARKETING", rateSolo: 0, ratePairMain: 0, ratePairSub: 0, kpiTarget: 0, loginMethods: ["google"], active: true },
  { id: "u_acc", name: "Lương Thu Hà", email: "accountant@emoasiatravel.com", role: "ACCOUNTANT", rateSolo: 0, ratePairMain: 0, ratePairSub: 0, kpiTarget: 0, loginMethods: ["google"], active: true },
];

const SETTINGS: Settings = {
  usdRate: 25_500,
  highMarginThreshold: 40,
  minMarginB2C: 17,
  minMarginGroup10: 15,
  minMarginGroup20: 12,
  requestSources: ["FB Ads", "Fanpage", "Whatsapp", "Website", "Email", "Tripadvisor", "Giới thiệu", "Khách cũ", "B2B"],
  depositPercent: 30,
  features: { quotes: true, settlement: true },
  companyName: "EMOASIA TRAVEL",
  companyAddress: "31 Khuc Hao, Danang, Vietnam",
  companyBranch: "63 Co Linh, Thach Ban, Hanoi, Vietnam",
  companyPhone: "(+84) 089 621 2988",
  companyEmail: "sales@emoasiatravel.com",
  companyWebsite: "www.emoasiatravel.com",
  invoicePaymentInfo: "Bank transfer: [Demo bank account — replace in Settings]\nOnline card payment (OnePay) / Wise: link sent by your sales consultant\nPlease include the booking code in the transfer note.",
  paymentMethods: ["Wise", "9pay", "Western Union", "Bank Transfer (cty)", "Bank Transfer (cá nhân)", "Tiền mặt", "PayPal"],
};

const FIRST = ["Alice", "Bella", "Chris", "Daisy", "Ethan", "Fiona", "George", "Hannah", "Ivan", "Julia", "Kevin",
  "Laura", "Mason", "Nora", "Oscar", "Paula", "Quinn", "Ruby", "Sam", "Tina", "Uma", "Victor", "Wendy", "Xavier", "Yara",
  "Zack", "Amir", "Bianca", "Carlos", "Diana", "Eli", "Freya", "Gabe", "Hugo", "Iris", "Jonah"];
const LAST = ["Walker", "Stone", "Rivera", "Brooks", "Hayes", "Morgan", "Patel", "Kapoor", "Lee", "Tran", "Cruz",
  "Reed", "Sato", "Kim", "Lopez", "Novak", "Price", "Quinn", "Shaw", "Young"];
const NATION: [string, string][] = [["Philippines", "PH"], ["Philippines", "PH"], ["Philippines", "PH"], ["India", "IN"], ["Australia", "AU"], ["Singapore", "SG"], ["USA", "US"]];
const ROUTES = [
  { name: "Hanoi - Sapa - Halong", days: 6 },
  { name: "Hanoi - Ninh Binh - Halong", days: 5 },
  { name: "Danang - Hoi An - Hue", days: 5 },
  { name: "Hanoi - Sapa - Halong - Danang - HCMC", days: 10 },
  { name: "Hanoi - Halong overnight cruise", days: 4 },
  { name: "HCMC - Mekong - Phu Quoc", days: 7 },
  { name: "Northern Vietnam grand loop", days: 8 },
];
const FEEDBACK = ["Khách đang so sánh giá với bên khác", "Chờ khách đặt vé máy bay", "Khách hỏi thêm về Sapa cuối tuần",
  "Khách muốn đổi sang khách sạn 4*", "Khách chưa trả lời, đã nhắn WhatsApp", "Khách hẹn trả lời cuối tuần",
  "Interested, hỏi chính sách trẻ em", "Gửi lại RV2 giảm 1 đêm Hà Nội"];

export function createSeed(today = todayISO()): DB {
  const r = rng(20261130);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const salesUsers = USERS.filter((u) => u.role === "SALES");
  let n = 0;
  const id = (p: string) => `${p}_${(++n).toString(36).padStart(4, "0")}`;

  const db: DB = {
    users: USERS.map((u) => ({ ...u, teams: u.teams ?? TEAMS_BY_ROLE[u.role] ?? [] })),
    requests: [], followUps: [], documents: [], bookings: [], payments: [], travellers: [], services: [],
    supplierPayments: [], opsLogs: [], internalNotes: [], customers: [], paymentDues: [], messageTemplates: [], messageLogs: [], suppliers: [], products: [], productPrices: [], quotes: [], quoteDays: [], quoteLines: [], contentBlocks: [], quoteBlocks: [], supplierRequests: [], resources: [], assignments: [],
    finAccounts: [], guideLedger: [], budgets: [], adjustments: [], salesInvoices: [], finPeriods: [], finEntries: [], finStatements: [], customerInvoices: [],
    kpiTiers: DEFAULT_KPI_TIERS.map((t) => ({ ...t })), settings: { ...SETTINGS },
  };

  // ---------- Requests (≈45, trong ~75 ngày gần nhất) ----------
  const statuses: RequestStatus[] = ["NEW", "NEW", "CONTACTED", "QUOTED", "QUOTED", "FOLLOW_UP", "FOLLOW_UP", "FOLLOW_UP", "LOST", "WON"];
  for (let i = 0; i < 45; i++) {
    const s = pick(salesUsers);
    const name = `${pick(FIRST)} ${pick(LAST)}`;
    const route = pick(ROUTES);
    const pax = pick([1, 2, 2, 2, 3, 4, 4, 5, 6, 7, 10, 12]);
    const received = addDays(today, -int(0, 75));
    const knowsDate = r() < 0.5;
    const travelStart = knowsDate ? addDays(today, int(15, 160)) : undefined;
    const month = addDays(today, int(30, 200)).slice(0, 7);
    let status = i < 6 ? "NEW" : pick(statuses);
    if (i >= 6 && received === today) status = "NEW";
    const [nation] = pick(NATION);
    const lead: Lead = {
      id: id("req"),
      salesId: s.id,
      customerName: (r() < 0.4 ? pick(["Ms. ", "Mr. "]) : "") + name,
      phone: r() < 0.6 ? `+63 9${int(10, 99)} ${int(100, 999)} ${int(1000, 9999)}` : undefined,
      email: r() < 0.4 ? `${name.split(" ")[0].toLowerCase()}.${int(10, 99)}@example.com` : undefined,
      nationality: nation,
      refPackage: `${route.days}D${route.days - 1}N`,
      travelDateText: knowsDate ? undefined : pick(["dec", "Jan 2027", "Feb or March", "April 19 to 25", "summer 2027"]),
      travelStart,
      receivedAt: i < 4 ? today : received,
      pax,
      days: route.days,
      customerNotes: route.name,
      leadNotes: r() < 0.3 ? pick(["all in package", "BAO GỒM VMB QT", "khách Ấn, ăn chay", "đi chương trình mới"]) : undefined,
      source: pick(SETTINGS.requestSources),
      status: status as RequestStatus,
      legacySource: "2026",
    };
    lead.code = buildTourCode({ start: travelStart, month: knowsDate ? undefined : month, tag: salesTag(s), name: lead.customerName, days: route.days, pax });
    if (["QUOTED", "FOLLOW_UP", "LOST", "WON"].includes(lead.status)) {
      lead.quoteSentAt = addDays(lead.receivedAt, int(0, 1));
      db.documents.push({ id: id("doc"), requestId: lead.id, kind: "PROGRAM", label: "RV1", url: "https://docs.google.com/document/d/demo", createdAt: lead.quoteSentAt });
      db.documents.push({ id: id("doc"), requestId: lead.id, kind: "PRICING", label: "RV1", url: "https://docs.google.com/spreadsheets/d/demo", createdAt: lead.quoteSentAt });
    }
    if (lead.status === "FOLLOW_UP") {
      const k = int(1, 4);
      let d = lead.quoteSentAt!;
      for (let j = 0; j < k; j++) {
        d = addDays(d, int(2, 6));
        if (d > today) break;
        db.followUps.push({ id: id("fu"), requestId: lead.id, date: d, feedback: pick(FEEDBACK), byId: s.id });
      }
      lead.nextFollowUpAt = addDays(today, int(-4, 5));
    }
    if (lead.status === "QUOTED") lead.nextFollowUpAt = r() < 0.5 ? addDays(today, int(-2, 3)) : undefined;
    if (lead.status === "LOST") lead.lostReason = pick(["Giá cao hơn đối thủ", "Khách huỷ chuyến", "Không phản hồi sau 5 lần FL"]);
    db.requests.push(lead);
  }

  // ---------- Bookings (≈18) ----------
  type Plan = { startOffset: number; ops: Booking["opsStatus"]; status: Booking["status"] };
  const plans: Plan[] = [
    { startOffset: -55, ops: "COMPLETED", status: "DONE" },
    { startOffset: -40, ops: "COMPLETED", status: "DONE" },
    { startOffset: -30, ops: "COMPLETED", status: "DONE" },
    { startOffset: -22, ops: "COMPLETED", status: "DONE" },
    { startOffset: -16, ops: "IN_PROGRESS", status: "DONE" }, // tour xong nhưng ops chưa xác nhận → hoa hồng tạm tính
    { startOffset: -9, ops: "COMPLETED", status: "DONE" },
    { startOffset: -3, ops: "COMPLETED", status: "RECEIVED" }, // đang chạy
    { startOffset: 0, ops: "COMPLETED", status: "RECEIVED" },
    { startOffset: 4, ops: "IN_PROGRESS", status: "RECEIVED" },
    { startOffset: 8, ops: "IN_PROGRESS", status: "RECEIVED" },
    { startOffset: 12, ops: "IN_PROGRESS", status: "RECEIVED" }, // margin cao bất thường
    { startOffset: 18, ops: "IN_PROGRESS", status: "RECEIVED" },
    { startOffset: 25, ops: "NOT_SENT", status: "PENDING" },
    { startOffset: 33, ops: "NOT_SENT", status: "PENDING" },
    { startOffset: 47, ops: "IN_PROGRESS", status: "RECEIVED" },
    { startOffset: 62, ops: "NOT_SENT", status: "PENDING" },
    { startOffset: 80, ops: "NOT_SENT", status: "PENDING" },
    { startOffset: 20, ops: "NOT_SENT", status: "CANCELLED" },
  ];
  const HOTELS: Record<string, string[]> = {
    "Hà Nội": ["Babylon Grand", "Sao Mai Boutique", "The Chi Boutique"],
    Sapa: ["Sapa Relax", "Cat Cat Galerie", "Sapa Charm"],
    "Hạ Long": ["Phoenix Cruise", "Doris Cruise"],
    "Hội An": ["Little Riverside", "Hoi An Silk Village"],
    "Đà Nẵng": ["Nalod Danang", "Sala Danang Beach"],
  };
  plans.forEach((p, i) => {
    const s = salesUsers[i % salesUsers.length];
    const support = i % 5 === 1 ? salesUsers[(i + 2) % salesUsers.length] : undefined;
    const route = pick(ROUTES);
    const adults = pick([2, 2, 3, 4, 4, 5, 6, 7, 11]);
    const children = r() < 0.2 ? 1 : 0;
    const startDate = addDays(today, p.startOffset);
    const endDate = addDays(startDate, route.days - 1);
    const closedAt = p.startOffset >= 20 && i % 2 === 0 ? addDays(today, -int(0, 20)) : addDays(today, Math.min(p.startOffset - int(20, 120), -int(0, 25)));
    const name = `${pick(["Ms. ", "Mr. "])}${pick(FIRST)} ${pick(LAST)}`;
    const [nation] = pick(NATION);
    const pax = adults + children;
    const perPax = int(7, 16) * 1_000_000;
    const land = Math.round((perPax * pax) / 1000) * 1000;
    const hasFlight = r() < 0.35;
    const airfare = hasFlight ? pax * int(4, 9) * 1_000_000 : 0;
    const b: Booking = {
      id: id("bkg"),
      code: buildTourCode({ start: startDate, tag: salesTag(s), name, days: route.days, pax }),
      salesId: s.id,
      supportSalesId: support?.id,
      customerName: name,
      phone: `+63 9${int(10, 99)} ${int(100, 999)} ${int(1000, 9999)}`,
      email: `${name.split(" ")[1].toLowerCase()}@example.com`,
      nationality: nation,
      adults,
      children,
      closedAt,
      startDate,
      endDate,
      status: p.status,
      landTourVN: land,
      landTourIntl: 0,
      airfare,
      note: route.name,
      opsStatus: p.ops,
      sentToOpsAt: p.ops === "NOT_SENT" ? undefined : addDays(closedAt, 2),
      opsCompletedAt: p.ops === "COMPLETED" ? addDays(startDate, -3) : undefined,
      opsCompletedById: p.ops === "COMPLETED" ? "u_om" : undefined,
      bkkStatus: p.ops === "NOT_SENT" ? undefined : "Booked",
      dietary: r() < 0.3 ? "Không ăn cay" : undefined,
      otherNotes: r() < 0.2 ? "Sinh nhật khách ngày thứ 3, chuẩn bị bánh kem trên du thuyền" : undefined,
    };
    db.bookings.push(b);

    // link request đã WON
    const lead: Lead = {
      id: id("req"), code: b.code, salesId: s.id, customerName: name, nationality: nation, receivedAt: addDays(closedAt, -int(3, 20)),
      pax, days: route.days, travelStart: startDate, customerNotes: route.name, source: pick(SETTINGS.requestSources),
      status: "WON", quoteSentAt: addDays(closedAt, -int(1, 3)), bookingId: b.id, legacySource: "2026",
    };
    b.requestId = lead.id;
    db.requests.push(lead);
    db.documents.push({ id: id("doc"), bookingId: b.id, kind: "PROGRAM", label: "RV2", url: "https://docs.google.com/document/d/demo", createdAt: closedAt });
    db.documents.push({ id: id("doc"), bookingId: b.id, kind: "PRICING", label: "RV2", url: "https://docs.google.com/spreadsheets/d/demo", createdAt: closedAt });

    // payments (D10: số tiền thực tế)
    if (p.status !== "PENDING" && p.status !== "CANCELLED") {
      const dep = Math.round((land * pick([0.2, 0.3, 0.3, 0.5]) + airfare) / 1000) * 1000;
      db.payments.push({ id: id("pay"), bookingId: b.id, date: addDays(closedAt, 1), amount: dep, currency: "USD", originalAmount: Math.round(dep / SETTINGS.usdRate), fxRate: SETTINGS.usdRate, method: pick(SETTINGS.paymentMethods), kind: "DEPOSIT" });
      if (p.status === "DONE") {
        db.payments.push({ id: id("pay"), bookingId: b.id, date: startDate, amount: land + airfare - dep, currency: "VND", method: "Tiền mặt", kind: "BALANCE" });
      }
    }

    // travellers
    if (p.ops !== "NOT_SENT") {
      for (let t = 0; t < pax; t++) {
        db.travellers.push({ id: id("tr"), bookingId: b.id, name: t === 0 ? name.replace(/^M[rs]+\. /, "").toUpperCase() : `${pick(FIRST)} ${pick(LAST)}`.toUpperCase(), sex: pick(["F", "M"]), dob: `${int(1950, 2015)}-0${int(1, 9)}-1${int(0, 9)}`, nationality: nation, passportNo: `P${int(1000000, 9999999)}`, note: t === 0 ? "Tour leader" : undefined });
      }
    }

    // ops services → chi phí (D6, D9)
    if (p.ops !== "NOT_SENT") {
      const target = p.startOffset === 12 ? 0.15 : p.startOffset === 8 ? 0.9 : pick([0.62, 0.66, 0.7, 0.74, 0.78]);
      const budget = land * target;
      const rooms = Math.ceil(pax / 2);
      const nights = route.days - 1;
      const regions = Object.keys(HOTELS);
      const lines: Omit<OpsService, "id" | "bookingId">[] = [];
      let day = startDate;
      const hotelShare = budget * 0.45;
      const perNight = Math.round(hotelShare / nights / rooms / 10000) * 10000;
      for (let k = 0; k < Math.min(nights, 3); k++) {
        const region = regions[k % regions.length];
        const n2 = k === 2 ? nights - 2 : 1;
        if (n2 <= 0) break;
        lines.push({ category: "HOTEL", region, supplierName: pick(HOTELS[region]), description: `${rooms} phòng`, detail: `${rooms} Deluxe TWN/DBL`, date: day, checkOut: addDays(day, n2), unitPrice: perNight, quantity: rooms * n2, status: "BOOKED", bookingRef: b.code.split("-").slice(0, 3).join("-") });
        day = addDays(day, n2);
      }
      lines.push({ category: "TRANSPORT", region: "Hà Nội", supplierName: "Xe Minh Phát", description: "Đón bay + city tour 1/2 ngày", detail: pax > 6 ? "16 chỗ" : "7 chỗ", date: startDate, unitPrice: Math.round(budget * 0.08 / 10000) * 10000, quantity: 1, status: "BOOKED", contactInfo: "Anh Tuấn 09xx xxx 123" });
      lines.push({ category: "GUIDE", region: "Hà Nội", supplierName: "Guide tự do", description: "Guide tiếng Anh full day", date: addDays(startDate, 1), unitPrice: 800_000, quantity: Math.max(1, route.days - 2), status: "BOOKED", contactInfo: "Mr. Bình 03xx xxx 319" });
      lines.push({ category: "JOIN_TOUR", region: "Hạ Long", supplierName: "Heritage Day Cruise", description: "Tour ghép tàu Hạ Long 1 ngày", date: addDays(startDate, 2), unitPrice: 1_030_000, quantity: pax, status: p.ops === "COMPLETED" ? "BOOKED" : pick(["BOOKED", "PENDING"]) });
      lines.push({ category: "TICKET", region: "Sapa", supplierName: "Sun World", description: "Vé Fansipan", date: addDays(startDate, 3), unitPrice: 800_000, quantity: pax, status: p.ops === "COMPLETED" ? "BOOKED" : "PENDING" });
      if (hasFlight) lines.push({ category: "FLIGHT", supplierName: "Đại lý vé ABC", description: "Vé QT khứ hồi (giá vốn)", date: startDate, unitPrice: Math.round((airfare / pax) * 0.92 / 1000) * 1000, quantity: pax, status: "BOOKED" });
      const sum = lines.reduce((t, l) => t + l.unitPrice * l.quantity, 0) - (hasFlight ? lines[lines.length - 1].unitPrice * pax : 0);
      if (sum < budget) lines.push({ category: "OTHER", description: "Bữa ăn, nước, phụ thu", unitPrice: Math.round((budget - sum) / 1000) * 1000, quantity: 1, status: "BOOKED" });
      if (p.startOffset === 12) lines.splice(1); // margin cao: mới nhập 1 dòng khách sạn
      for (const l of lines) {
        const sv: OpsService = { id: id("svc"), bookingId: b.id, ...l };
        db.services.push(sv);
        if (p.ops === "COMPLETED" && r() < 0.8) db.supplierPayments.push({ id: id("sp"), opsServiceId: sv.id, date: addDays(startDate, -int(1, 7)), amount: sv.unitPrice * sv.quantity });
      }
      db.opsLogs.push({ id: id("log"), bookingId: b.id, date: b.sentToOpsAt!, content: "Nhận booking từ sales, bắt đầu đặt dịch vụ", byId: "u_om" });
      if (p.ops === "COMPLETED") db.opsLogs.push({ id: id("log"), bookingId: b.id, date: b.opsCompletedAt!, content: "Đã đặt đủ dịch vụ, gửi final confirmation", byId: "u_om" });
    }

  });

  // ---------- Khách hàng (một số khách quay lại nhiều lần) ----------
  db.requests.forEach((r, i) => {
    const prev = i > 9 && i % 9 === 4 ? db.requests[i - 7] : undefined;
    if (prev?.customerId) {
      Object.assign(r, { customerId: prev.customerId, customerName: prev.customerName, phone: prev.phone, email: prev.email, nationality: prev.nationality });
      // Code tour chứa tên khách → đổi theo tên khách quay lại
      const rename = (code?: string) => {
        if (!code) return code;
        const parts = code.split("-");
        parts[2] = nameToken(prev.customerName);
        return parts.join("-");
      };
      r.code = rename(r.code);
      const b = db.bookings.find((x) => x.requestId === r.id);
      if (b) {
        const oldRef = b.code.split("-").slice(0, 3).join("-");
        Object.assign(b, { customerName: prev.customerName, phone: prev.phone, email: prev.email, code: rename(b.code) });
        const newRef = b.code.split("-").slice(0, 3).join("-");
        for (const sv of db.services.filter((x) => x.bookingId === b.id && x.bookingRef === oldRef)) sv.bookingRef = newRef;
        for (const t of db.travellers.filter((x) => x.bookingId === b.id).slice(0, 1)) t.name = prev.customerName.replace(/^M[rs]+\. /, "").toUpperCase();
      }
      return;
    }
    const c: Customer = { id: id("cus"), name: r.customerName, phone: r.phone, phoneKey: phoneKey(r.phone), email: r.email, nationality: r.nationality };
    db.customers.push(c);
    r.customerId = c.id;
  });

  // ---------- Điều hành phụ trách + trạng thái chờ NCC (O1) ----------
  let k = 0;
  for (const b of db.bookings) {
    if (b.opsStatus === "NOT_SENT") continue;
    b.opsOwnerId = "u_om";
    for (const sv of db.services.filter((x) => x.bookingId === b.id && x.status === "PENDING")) {
      k++;
      if (k % 3 === 1) Object.assign(sv, { status: "REQUESTED", requestedAt: `${addDays(today, -2)}T02:00:00.000Z` });
      else if (k % 3 === 2) Object.assign(sv, { status: "ON_HOLD", holdUntil: addDays(today, 1), requestedAt: `${addDays(today, -3)}T02:00:00.000Z` });
    }
  }

  // ---------- Xếp phòng mẫu: 2 khách / phòng ----------
  for (const b of db.bookings) {
    db.travellers.filter((t) => t.bookingId === b.id).forEach((t, i) => { if (i < 6) t.room = `R${Math.floor(i / 2) + 1} TWN`; });
  }

  // ---------- Guide / tài xế (hư cấu) + phân công ----------
  const R = (kind: "GUIDE" | "DRIVER", name: string, extra: Partial<Resource> = {}): Resource => ({ id: id("res"), kind, name, active: true, ...extra });
  db.resources.push(
    R("GUIDE", "Nguyễn Văn Bình", { phone: "0900 111 001", region: "NORTH", languages: "English", dailyRate: 800_000 }),
    R("GUIDE", "Trần Thị Hoa", { phone: "0900 111 002", region: "NORTH", languages: "English, French", dailyRate: 900_000 }),
    R("GUIDE", "Lê Minh Quân", { phone: "0900 111 003", region: "CENTRAL", languages: "English", dailyRate: 750_000 }),
    R("DRIVER", "Phạm Văn Tuấn", { phone: "0900 222 001", region: "NORTH", vehicle: "Ford Transit 16 chỗ" }),
    R("DRIVER", "Đỗ Văn Nam", { phone: "0900 222 002", region: "NORTH", vehicle: "Toyota Innova 7 chỗ" }),
  );
  db.bookings
    .filter((b) => b.opsStatus !== "NOT_SENT" && b.status !== "CANCELLED" && b.endDate >= addDays(today, -3))
    .slice(0, 4)
    .forEach((b, i) => {
      db.assignments.push({ id: id("asg"), resourceId: db.resources[i % 2].id, bookingId: b.id, dateFrom: b.startDate, dateTo: b.endDate });
      db.assignments.push({ id: id("asg"), resourceId: db.resources[3 + (i % 2)].id, bookingId: b.id, dateFrom: b.startDate, dateTo: b.endDate });
    });

  // ---------- Danh mục & giá (hư cấu) ----------
  Object.assign(db, seedCatalog(id, Number(today.slice(0, 4))));
  seedQuotes(db, id, today);
  // Dữ liệu trình diễn D3–O3 (báo giá khách xác nhận, yêu cầu NCC, voucher, hoá đơn…)
  db.seedNotifications = seedShowcase(db, id, today);
  // Kế toán & quyết toán (F1–F3)
  seedFinance(db, id, today);
  // Invoice gửi khách (demo): booking sắp đi đã có cọc
  const invB = db.bookings.find((b) => b.status === "RECEIVED" && b.startDate > today && b.airfare > 0) ?? db.bookings.find((b) => b.status === "RECEIVED" && b.startDate > today);
  if (invB) {
    db.customerInvoices.push({
      id: id("inv"), bookingId: invB.id, invoiceNo: invoiceNumber(invB.code, 1), issuedDate: addDays(today, -10), currency: "USD", fxRate: SETTINGS.usdRate,
      lines: defaultInvoiceLines(invB, SETTINGS.usdRate), depositLandPct: 20, depositOtherPct: 100, showReceived: false,
      notes: "Prices include all services as per the confirmed program.", status: "SENT", token: "DemoInvoiceLinkAbcdef234", sentAt: `${addDays(today, -10)}T03:00:00.000Z`,
      viewCount: 2, createdById: invB.salesId,
    });
  }

  // ---------- Lịch thanh toán dự kiến ----------
  for (const b of db.bookings.filter((x) => x.status !== "CANCELLED")) {
    for (const d of suggestSchedule(b, 30, addDays)) db.paymentDues.push({ id: id("due"), bookingId: b.id, ...d });
  }

  return db;
}
