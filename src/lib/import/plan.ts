/**
 * Kế hoạch import (Phase B — đợt 1): đọc CSV xuất từ các Google Sheet đang dùng,
 * chuẩn hoá, ghép request ↔ booking theo code, sinh danh sách lỗi và bảng đối chiếu.
 * Hàm thuần — KHÔNG ghi DB. Bước ghi nằm ở ./write.ts.
 *
 * Nguồn (CSV, File → Download → CSV trên đúng tab):
 *  - Manage Requests › All Requests          → request + khách hàng
 *  - Manage Requests › Follow up 2026        → follow-up + trạng thái request
 *  - Manage Bookings › All Bookings          → booking, thanh toán, chi phí chuẩn, hoa hồng
 *  - LIST OF BOOKINGS › 2026                 → trạng thái điều hành, cut-off, ghi chú
 */
import type { LostCode } from "../domain/lost";
import { parsePaxRange } from "../domain/pax-range";
import { phoneKey } from "../domain/customer";
import { checkTourCode, CODE_ISSUE_LABEL } from "../domain/code";
import { addDays } from "../domain/dates";
import { normalizeNationality } from "../domain/countries";
import { ratesAt } from "../domain/commission";
import type { BookingStatus, CommissionSnapshot, ISODate, OpsStatus, RateChange, RequestStatus } from "../domain/types";
import { codeKey, parseBool, parseDate, parseIntLoose, parseMoney, readTable } from "./parse";

/** Quốc tịch trên Sheet → tên chuẩn; không nhận ra → giữ chữ gốc + cảnh báo (sửa tay trong app sau) */
function nat(raw: string, warn: (m: string) => void): string | undefined {
  if (!raw?.trim()) return undefined;
  const n = normalizeNationality(raw);
  if (!n) warn(`Quốc tịch "${raw}" chưa nhận ra — giữ nguyên chữ gốc, chọn lại trong app`);
  return n ?? raw.trim();
}

/** Bảng của từng tab sheet cũ: chữ CSV hoặc bảng đã đọc từ .xlsx */
export interface ImportFiles {
  requests?: string | string[][];
  followUps?: string | string[][];
  bookings?: string | string[][];
  opsList?: string | string[][];
}

export interface ImportUser {
  id: string;
  name: string;
  salesCode?: string;
  role: string;
  rateSolo: number;
  ratePairMain: number;
  ratePairSub: number;
  rateHistory?: RateChange[];
}

export interface PlanOptions {
  /** Lấy request nhận từ ngày này; booking chốt hoặc kết thúc từ ngày này (và mọi tour chưa kết thúc) */
  from: ISODate;
  today: ISODate;
  users: ImportUser[];
}

export type IssueLevel = "error" | "warn";
export interface Issue {
  level: IssueLevel;
  sheet: "Requests" | "Follow up" | "Bookings" | "LIST OF BOOKINGS" | "Tài khoản";
  line?: number;
  code?: string;
  message: string;
}

export interface PlanCustomer { key: string; name: string; phone?: string; email?: string; nationality?: string; phoneKey?: string }

export interface PlanRequest {
  key: string;
  line: number;
  code?: string;
  salesCode?: string;
  customerKey: string;
  customerName: string;
  email?: string;
  phone?: string;
  nationality?: string;
  refPackage?: string;
  travelStart?: ISODate;
  travelDateText?: string;
  customerType?: string;
  receivedAt: ISODate;
  pax?: number;
  paxMax?: number;
  days?: number;
  star?: string;
  customerNotes?: string;
  leadNotes?: string;
  source?: string;
  status: RequestStatus;
  lostCode?: LostCode;
  lostReason?: string;
  quoteSentAt?: ISODate;
  bookingKey?: string;
}

export interface PlanFollowUp { requestKey: string; date: ISODate; feedback: string; salesCode?: string }

export interface PlanBooking {
  key: string;
  line: number;
  code: string;
  requestKey?: string;
  salesCode: string;
  supportSalesCode?: string;
  customerName: string;
  phone?: string;
  email?: string;
  nationality?: string;
  adults: number;
  closedAt: ISODate;
  startDate: ISODate;
  endDate: ISODate;
  status: BookingStatus;
  landTourVN: number;
  landTourIntl: number;
  airfare: number;
  note?: string;
  opsStatus: OpsStatus;
  sentToOpsAt?: ISODate;
  opsCompletedAt?: ISODate;
  bkkStatus?: string;
  cutOffDate?: ISODate;
  otherNotes?: string;
  cost: number;
  payments: { date: ISODate; amount: number; kind: "DEPOSIT" | "BALANCE"; method?: string; note?: string }[];
  programUrl?: string;
  commissionSnapshot?: CommissionSnapshot;
  /** Số liệu sheet để đối chiếu */
  sheet: { total: number; profit: number | null; mainCom: number | null; supportCom: number | null };
}

export interface ReconcileRow {
  month: string;
  salesCode: string;
  bookings: number;
  sheetRevenue: number;
  appRevenue: number;
  sheetProfit: number;
  appProfit: number;
  sheetCommission: number;
  appCommission: number;
}

export interface ImportPlan {
  salesCodes: { code: string; userId?: string; userName?: string; requests: number; bookings: number }[];
  customers: PlanCustomer[];
  requests: PlanRequest[];
  followUps: PlanFollowUp[];
  bookings: PlanBooking[];
  issues: Issue[];
  skipped: { requests: number; bookings: number };
  reconcile: ReconcileRow[];
  assumptions: string[];
}

const REQ_COLS = ["Code Tour", "Sales", "Name", "Ngày nhận request"];
const FU_COLS = ["Code", "Sales", "Name", "Status"];
const BKG_COLS = ["Code", "Tên khách", "Sales", "Thời gian đến", "Thời gian đi"];
const OPS_COLS = ["CODE", "BKK status"];

/** Cột nhận diện từng tab sheet cũ (thứ tự kiểm tra: bookings trước vì tab khác cũng có Code / Sales) */
export const LEGACY_SIGNATURES: [keyof ImportFiles, string[]][] = [
  ["bookings", BKG_COLS],
  ["requests", REQ_COLS],
  ["opsList", OPS_COLS],
  ["followUps", FU_COLS],
];

const CANCELLED_WORDS = ["cancel", "cancelled", "canceled", "huỷ", "hủy"];
const RUNNING_WORDS = ["done", "operating", "booked", "received", "pending"];

const STALE_DAYS = 90;

export function buildImportPlan(files: ImportFiles, opt: PlanOptions): ImportPlan {
  const issues: Issue[] = [];
  const assumptions: string[] = [];
  const skipped = { requests: 0, bookings: 0 };
  const userByCode = new Map(opt.users.filter((u) => u.salesCode).map((u) => [u.salesCode!.toLowerCase(), u]));
  const codeUse = new Map<string, { display: string; requests: number; bookings: number }>();
  const useCode = (c: string | undefined, kind: "requests" | "bookings") => {
    if (!c) return;
    const k = c.toLowerCase();
    const u = codeUse.get(k) ?? { display: c, requests: 0, bookings: 0 };
    u[kind]++;
    codeUse.set(k, u);
  };

  /* ---------- Bookings ---------- */
  const bookings: PlanBooking[] = [];
  const bookingByCode = new Map<string, PlanBooking>();
  if (files.bookings) {
    const t = readTable(files.bookings, BKG_COLS);
    if (t.missing.length) issues.push({ level: "error", sheet: "Bookings", message: `Không thấy cột: ${t.missing.join(", ")} — tải đúng tab "All Bookings"?` });
    for (const r of t.rows) {
      const code = r.get("Code");
      const name = r.get("Tên khách");
      if (!code && !name) continue;
      const err = (message: string) => issues.push({ level: "error", sheet: "Bookings", line: r.line, code, message });
      const warn = (message: string) => issues.push({ level: "warn", sheet: "Bookings", line: r.line, code, message });
      const startDate = parseDate(r.get("Thời gian đến"));
      const endDate = parseDate(r.get("Thời gian đi")) ?? startDate;
      if (!code) { err("Thiếu code"); skipped.bookings++; continue; }
      if (!startDate || !endDate) { err(`Ngày đến / về không đọc được ("${r.get("Thời gian đến")}" / "${r.get("Thời gian đi")}")`); skipped.bookings++; continue; }
      if (r.get("Thời gian đi") && !parseDate(r.get("Thời gian đi"))) warn(`Ngày về không đọc được "${r.get("Thời gian đi")}" — tạm lấy ngày đến`);
      let closedAt = parseDate(r.get("Ngày chốt booking"));
      const inScope = endDate >= opt.from || (closedAt ?? startDate) >= opt.from;
      if (!inScope) { skipped.bookings++; continue; }
      if (!closedAt) { warn(r.get("Ngày chốt booking") ? `Ngày chốt booking không đọc được "${r.get("Ngày chốt booking")}" — tạm lấy ngày đến` : "Thiếu ngày chốt booking — tạm lấy ngày đến"); closedAt = startDate; }
      else if (closedAt > endDate) warn(`Ngày chốt ${closedAt} sau ngày về ${endDate} — có thể gõ nhầm năm (ảnh hưởng tháng tính KPI)`);
      const salesCode = r.get("Sales");
      if (!salesCode) { err("Thiếu sales"); skipped.bookings++; continue; }
      const rawStatus = r.get("Status").toLowerCase();
      const status: BookingStatus = CANCELLED_WORDS.includes(rawStatus) ? "CANCELLED" : "ACTIVE";
      if (rawStatus && status === "ACTIVE" && !RUNNING_WORDS.includes(rawStatus)) warn(`Trạng thái "${r.get("Status")}" chưa biết — coi như booking đang chạy`);
      const money = (col: string) => {
        const raw = r.get(col);
        const v = parseMoney(raw);
        if (v === null) { warn(`${col}: không đọc được số "${raw}" — tính là 0`); return 0; }
        return v;
      };
      const land = money("Land tour VN");
      const intl = money("Land tour Nước ngoài");
      const air = money("Vé máy bay");
      const total = money("Tổng giá bán") || land + intl + air;
      // Giữ đúng tổng giá bán của sheet: phần chênh dồn vào land tour VN
      let landTourVN = land;
      if (Math.abs(land + intl + air - total) > 1000) {
        landTourVN = Math.max(0, total - intl - air);
        if (land) warn(`Land VN + nước ngoài + vé MB (${land + intl + air}) ≠ Tổng giá bán (${total}) — lấy theo tổng`);
      }
      const cost = money("Chi phí chuẩn");
      const deposit = money("Deposit Amount");
      const payments: PlanBooking["payments"] = [];
      if (deposit > 0) {
        if (r.get("Deposit Date") && !parseDate(r.get("Deposit Date"))) warn(`Ngày cọc không đọc được "${r.get("Deposit Date")}" — tạm lấy ngày chốt`);
        payments.push({ date: parseDate(r.get("Deposit Date")) ?? closedAt, amount: deposit, kind: "DEPOSIT", method: r.get("Deposit By") || undefined, note: "Import từ sheet" });
      }
      const price = landTourVN + intl + air;
      const ended = endDate < opt.today;
      if (status !== "CANCELLED" && (rawStatus === "done" || ended) && price - deposit > 0) {
        payments.push({ date: endDate, amount: price - deposit, kind: "BALANCE", note: "Import: tour đã xong, coi như đã thu đủ" });
      }
      const extra = parseMoney(r.get("Số tiền phát sinh"));
      const notes = [r.get("Note"), extra ? `Phát sinh ${r.get("Số tiền phát sinh")} (${r.get("Ngày phát sinh")})` : ""].filter(Boolean).join(" · ");
      // Ô trống = sheet chưa có số (khác 0)
      const cellMoney = (col: string) => (r.get(col) ? parseMoney(r.get(col)) : null);
      const sheetProfit = cellMoney("Lợi nhuận");
      const mainCom = cellMoney("Hoa hồng sales chính");
      const supportCom = cellMoney("Hoa hồng sales hỗ trợ");
      const supportSalesCode = r.get("Sales Hỗ Trợ") || undefined;
      const profit = sheetProfit ?? price - cost;
      const pax = parseIntLoose(r.get("Số lượng khách")) ?? 1;
      for (const i of checkTourCode(code, { start: startDate, pax })) {
        if (i === "FORMAT") warn(CODE_ISSUE_LABEL[i]);
      }
      const b: PlanBooking = {
        key: `b${r.line}`, line: r.line, code: code.trim(), salesCode, supportSalesCode,
        customerName: name || code, phone: r.get("Phone") || undefined, email: r.get("Email") || undefined, nationality: nat(r.get("Quốc tịch"), warn),
        adults: pax, closedAt, startDate, endDate, status, landTourVN, landTourIntl: intl, airfare: air, note: notes || undefined,
        opsStatus: status === "CANCELLED" ? "NOT_SENT" : ended ? "COMPLETED" : rawStatus === "operating" || rawStatus === "booked" ? "IN_PROGRESS" : "NOT_SENT",
        sentToOpsAt: ended || rawStatus === "operating" || rawStatus === "booked" ? closedAt : undefined,
        opsCompletedAt: ended && status !== "CANCELLED" ? endDate : undefined,
        cost, payments, programUrl: /^https?:\/\//.test(r.get("Link Chương trình")) ? r.get("Link Chương trình") : undefined,
        // Tour đã xong: chốt hoa hồng đúng số trên sheet (không tính lại theo tỉ lệ hiện tại)
        commissionSnapshot:
          ended && status !== "CANCELLED" && mainCom !== null
            ? {
                finalizedAt: endDate, profit,
                mainRate: profit ? (mainCom ?? 0) / profit : 0, mainAmount: mainCom ?? 0,
                supportRate: profit && supportCom ? supportCom / profit : 0, supportAmount: supportCom ?? 0,
              }
            : undefined,
        sheet: { total, profit: sheetProfit, mainCom, supportCom },
      };
      const k = codeKey(code);
      const dup = bookingByCode.get(k);
      if (dup && dup.status !== "CANCELLED" && b.status !== "CANCELLED") {
        err(`Trùng code với dòng ${dup.line} — bỏ qua dòng này`);
        skipped.bookings++;
        continue;
      }
      if (!dup || dup.status === "CANCELLED") bookingByCode.set(k, b);
      bookings.push(b);
      useCode(salesCode, "bookings");
      useCode(supportSalesCode, "bookings");
    }
  }

  /* ---------- LIST OF BOOKINGS (điều hành) ---------- */
  if (files.opsList) {
    const t = readTable(files.opsList, OPS_COLS);
    if (t.missing.length) issues.push({ level: "error", sheet: "LIST OF BOOKINGS", message: `Không thấy cột: ${t.missing.join(", ")}` });
    for (const r of t.rows) {
      const code = r.get("CODE");
      if (!code) continue;
      const b = bookingByCode.get(codeKey(code));
      if (!b) {
        issues.push({ level: "warn", sheet: "LIST OF BOOKINGS", line: r.line, code, message: "Không tìm thấy booking cùng code trong All Bookings" });
        continue;
      }
      b.bkkStatus = r.get("BKK status") || b.bkkStatus;
      b.cutOffDate = parseDate(r.get("COD (Cut of date)")) ?? b.cutOffDate;
      b.otherNotes = r.get("Notes") || b.otherNotes;
      if (b.opsStatus === "NOT_SENT" && b.status !== "CANCELLED") {
        b.opsStatus = "IN_PROGRESS";
        b.sentToOpsAt ??= b.closedAt;
      }
    }
  }

  /* ---------- Follow up 2026 ---------- */
  const fuByCode = new Map<string, { line: number; status: string; notes: string; dates: ISODate[]; salesCode?: string }>();
  if (files.followUps) {
    const t = readTable(files.followUps, FU_COLS);
    if (t.missing.length) issues.push({ level: "error", sheet: "Follow up", message: `Không thấy cột: ${t.missing.join(", ")}` });
    for (const r of t.rows) {
      const code = r.get("Code");
      if (!code) continue;
      const dates: ISODate[] = [];
      for (let i = 1; i <= 10; i++) {
        const raw = r.get(`Dates Follow up ${i}`) || r.get(`Dates  Follow up ${i}`);
        if (!raw) continue;
        const d = parseDate(raw);
        if (d) dates.push(d);
        else issues.push({ level: "warn", sheet: "Follow up", line: r.line, code, message: `Ngày follow-up ${i} không đọc được "${raw}"` });
      }
      fuByCode.set(codeKey(code), { line: r.line, status: r.get("Status"), notes: r.get("Notes"), dates, salesCode: r.get("Sales") || undefined });
    }
  }

  /* ---------- Requests ---------- */
  const requests: PlanRequest[] = [];
  const followUps: PlanFollowUp[] = [];
  const customers = new Map<string, PlanCustomer>();
  // Gom khách trong file theo 9 số cuối (phoneKey chỉ là khoá tra 7 số, hai khách khác nhau có thể trùng)
  const phoneId = (phone?: string) => (phoneKey(phone) ? phone!.replace(/\(0\)/g, "").replace(/\D/g, "").slice(-9) : undefined);
  const customerKeyOf = (name: string, phone?: string, email?: string, nationality?: string) => {
    const pk = phoneId(phone);
    const ek = email?.trim().toLowerCase() || undefined;
    const key = pk ? `p:${pk}` : ek ? `e:${ek}` : `n:${name.trim().toLowerCase()}:${customers.size}`;
    if (!customers.has(key)) customers.set(key, { key, name, phone, email, nationality, phoneKey: phoneKey(phone) });
    return key;
  };
  const reqByCode = new Map<string, PlanRequest>();
  let staleLost = 0;
  let nonRequest = 0;
  let nameMatched = 0;
  // Ghép dự phòng khi code request ≠ code booking (code đổi sau khi chốt, vd. NA1226-… → 101226-…):
  // cùng khách (SĐT / email / tên chuẩn hoá) và cùng sales, booking chốt sau ngày nhận request.
  const nameKey = (v: string) =>
    v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase()
      .replace(/\b(mr|mrs|ms|miss|dr)\.?\s+/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const linked = new Set<string>();
  const byPerson = new Map<string, PlanBooking[]>();
  for (const b of bookings) {
    if (b.status === "CANCELLED") continue;
    const keys = [nameKey(b.customerName) && `n:${nameKey(b.customerName)}`, phoneId(b.phone) && `p:${phoneId(b.phone)}`, b.email && `e:${b.email.trim().toLowerCase()}`];
    for (const key of keys) if (key) byPerson.set(key, [...(byPerson.get(key) ?? []), b]);
  }
  const matchPerson = (name: string, phone: string | undefined, email: string | undefined, salesCode: string | undefined, receivedAt: ISODate) => {
    const keys = [phoneId(phone) && `p:${phoneId(phone)}`, email && `e:${email.trim().toLowerCase()}`, nameKey(name) && `n:${nameKey(name)}`];
    for (const key of keys) {
      if (!key) continue;
      const c = (byPerson.get(key) ?? [])
        .filter((b) => !linked.has(b.key) && !b.requestKey && b.closedAt >= addDays(receivedAt, -3) && (!salesCode || b.salesCode.toLowerCase() === salesCode.toLowerCase()))
        .sort((a, b) => a.closedAt.localeCompare(b.closedAt));
      if (c.length) return c[0];
    }
    return undefined;
  };
  if (files.requests) {
    const t = readTable(files.requests, REQ_COLS);
    if (t.missing.length) issues.push({ level: "error", sheet: "Requests", message: `Không thấy cột: ${t.missing.join(", ")} — tải đúng tab "All Requests"?` });
    for (const r of t.rows) {
      const code = r.get("Code Tour");
      const name = r.get("Name");
      if (!code && !name) continue;
      const warn = (message: string) => issues.push({ level: "warn", sheet: "Requests", line: r.line, code, message });
      const receivedAt = parseDate(r.get("Ngày nhận request"));
      // Dòng không phải request mới: báo giá lại (revise), đào tạo (training), B2B ghi chú
      if (!receivedAt && /^(revise|training|b2b)$/i.test(r.get("Ngày nhận request"))) {
        nonRequest++;
        skipped.requests++;
        continue;
      }
      if (!receivedAt) {
        issues.push({ level: "error", sheet: "Requests", line: r.line, code, message: `Ngày nhận request không đọc được "${r.get("Ngày nhận request")}"` });
        skipped.requests++;
        continue;
      }
      if (receivedAt < opt.from) { skipped.requests++; continue; }
      const salesCode = r.get("Sales") || undefined;
      if (code && checkTourCode(code).includes("FORMAT")) warn(CODE_ISSUE_LABEL.FORMAT);
      const travelRaw = r.get("Travel Date");
      const travelStart = parseDate(travelRaw) ?? undefined;
      const k = code ? codeKey(code) : "";
      let b = k ? bookingByCode.get(k) : undefined;
      if (b && (linked.has(b.key) || b.requestKey)) b = undefined;
      if (!b) {
        b = matchPerson(name, r.get("Phone") || undefined, r.get("Email") || undefined, salesCode, receivedAt);
        if (b) nameMatched++;
      }
      if (b && b.status !== "CANCELLED") linked.add(b.key);
      const fu = k ? fuByCode.get(k) : undefined;
      const fuStatus = (fu?.status ?? "").toLowerCase();
      let status: RequestStatus;
      let lostReason: string | undefined, lostCode: LostCode | undefined;
      if (b && b.status !== "CANCELLED") status = "WON";
      else if (b?.status === "CANCELLED") { status = "LOST"; lostCode = "OTHER"; lostReason = "Booking đã huỷ (import)"; }
      else if (fuStatus.includes("confirmed")) status = "WON";
      else if (fuStatus.includes("booked with others")) { status = "LOST"; lostCode = "COMPETITOR"; }
      else if (fuStatus.includes("no reply")) { status = "LOST"; lostCode = "NO_REPLY"; }
      else if (fu) status = "FOLLOW_UP";
      else if (parseBool(r.get("Converted"))) status = "WON";
      else if (travelStart && travelStart < opt.today) { status = "LOST"; lostCode = "NO_REPLY"; lostReason = "Đã qua ngày đến (import)"; staleLost++; }
      else if (receivedAt < addDays(opt.today, -STALE_DAYS)) { status = "LOST"; lostCode = "NO_REPLY"; lostReason = `Không có hoạt động > ${STALE_DAYS} ngày (import)`; staleLost++; }
      else status = receivedAt >= addDays(opt.today, -3) ? "NEW" : "CONTACTED";
      if (status === "WON" && !b) warn("Ghi là đã chốt nhưng không tìm thấy booking cùng code");
      const phone = r.get("Phone") || undefined;
      const email = r.get("Email") || undefined;
      const req: PlanRequest = {
        key: `r${r.line}`, line: r.line, code: code || undefined, salesCode, customerKey: customerKeyOf(name || code, phone, email),
        customerName: name || code, email, phone, refPackage: r.get("Ref Packages") || undefined,
        travelStart, travelDateText: travelStart ? undefined : travelRaw || undefined, customerType: r.get("Loại khách") || undefined,
        receivedAt, ...(parsePaxRange(r.get("No of pax")) ?? { pax: parseIntLoose(r.get("No of pax")) }), days: parseIntLoose(r.get("Days")), star: r.get("Star") || undefined,
        customerNotes: r.get("Notes của khách") || undefined, leadNotes: r.get("Notes của Lead") || undefined, source: r.get("Nguồn Request") || undefined,
        status, lostCode, lostReason, quoteSentAt: fu?.dates[0] ? addDays(fu.dates[0], -1) : undefined,
        bookingKey: b && b.status !== "CANCELLED" ? b.key : undefined,
      };
      if (k && reqByCode.has(k)) warn(`Trùng code với request dòng ${reqByCode.get(k)!.line} — vẫn nhập cả hai`);
      if (k && !reqByCode.has(k)) reqByCode.set(k, req);
      if (b && !b.requestKey && req.bookingKey) b.requestKey = req.key;
      requests.push(req);
      useCode(salesCode, "requests");
      if (fu) {
        fu.dates.forEach((date, i) => {
          // Sheet cũ chỉ có ngày từng lần + một ô Notes chung → ghi chú vào lần cuối, các lần trước để trống (chưa phản hồi)
          followUps.push({ requestKey: req.key, date, salesCode: fu.salesCode ?? salesCode, feedback: i === fu.dates.length - 1 ? fu.notes ?? "" : "" });
        });
        if (!fu.dates.length && fu.notes) followUps.push({ requestKey: req.key, date: receivedAt, salesCode: fu.salesCode ?? salesCode, feedback: fu.notes });
      }
    }
  }
  // Follow-up không khớp request nào
  for (const [k, fu] of fuByCode) if (!reqByCode.has(k)) issues.push({ level: "warn", sheet: "Follow up", line: fu.line, code: k, message: "Không tìm thấy request cùng code — bỏ qua follow-up này" });
  // Booking không có request gốc (vẫn nhập, hiện như chuyến đi chỉ có booking)
  const orphan = bookings.filter((b) => !b.requestKey && b.status !== "CANCELLED").length;

  if (nonRequest) assumptions.push(`${nonRequest} dòng ghi "revise" / "training" / "B2B" ở cột Ngày nhận request được bỏ qua (không phải request mới).`);
  if (nameMatched) assumptions.push(`${nameMatched} request được ghép với booking theo khách (SĐT / email / tên) + cùng sales vì code đã đổi sau khi chốt.`);
  if (staleLost) assumptions.push(`${staleLost} request cũ không có follow-up/booking được đánh dấu "Không chốt" (đã qua ngày đến hoặc > ${STALE_DAYS} ngày không hoạt động) để Pipeline không bị dồn.`);
  if (orphan) assumptions.push(`${orphan} booking không tìm thấy request cùng code (hoặc request ngoài phạm vi ngày) — vẫn nhập, hiện như chuyến đi chỉ có booking.`);
  assumptions.push("Booking đã kết thúc: điều hành = Đã chốt, coi như đã thu đủ tiền, hoa hồng chốt đúng số trên sheet.");
  assumptions.push('Chi phí mỗi booking = 1 dòng "Chi phí chuẩn (import)" trong Phiếu điều tour; tour sắp đi cần điều hành nhập chi tiết dịch vụ.');

  /* ---------- Tài khoản ---------- */
  const salesCodes = [...codeUse.entries()]
    .map(([k, { display, requests, bookings }]) => {
      const u = userByCode.get(k);
      return { code: display, userId: u?.id, userName: u?.name, requests, bookings };
    })
    .sort((a, b) => b.requests + b.bookings - (a.requests + a.bookings));
  for (const s of salesCodes) {
    if (!s.userId) issues.push({ level: "warn", sheet: "Tài khoản", code: s.code, message: `Mã "${s.code}" chưa gắn tài khoản (${s.requests} request, ${s.bookings} booking) — sẽ tạo tài khoản tạm đã khoá. Nên tạo tài khoản thật với mã sales này trước khi nhập.` });
  }

  /* ---------- Đối chiếu theo tháng kết thúc tour × sales ---------- */
  const rec = new Map<string, ReconcileRow>();
  for (const b of bookings) {
    if (b.status === "CANCELLED") continue;
    const month = b.endDate.slice(0, 7);
    const key = `${month}|${b.salesCode.toLowerCase()}`;
    const row = rec.get(key) ?? { month, salesCode: b.salesCode, bookings: 0, sheetRevenue: 0, appRevenue: 0, sheetProfit: 0, appProfit: 0, sheetCommission: 0, appCommission: 0 };
    const price = b.landTourVN + b.landTourIntl + b.airfare;
    const appProfit = price - b.cost;
    const u = userByCode.get(b.salesCode.toLowerCase());
    const sup = b.supportSalesCode ? userByCode.get(b.supportSalesCode.toLowerCase()) : undefined;
    const appCom = b.commissionSnapshot
      ? b.commissionSnapshot.mainAmount + b.commissionSnapshot.supportAmount
      : appProfit * ((u ? ratesAt(u, b.closedAt)[b.supportSalesCode ? "main" : "solo"] : 0) + (sup ? ratesAt(sup, b.closedAt).support : 0));
    row.bookings++;
    row.sheetRevenue += b.sheet.total;
    row.appRevenue += price;
    // Lợi nhuận / hoa hồng chỉ so khi sheet có số (tour chưa chạy thường chưa điền)
    if (b.sheet.profit !== null) {
      row.sheetProfit += b.sheet.profit;
      row.appProfit += b.commissionSnapshot ? b.commissionSnapshot.profit : appProfit;
    }
    if (b.sheet.mainCom !== null) {
      row.sheetCommission += b.sheet.mainCom + (b.sheet.supportCom ?? 0);
      row.appCommission += appCom;
    }
    rec.set(key, row);
  }
  const reconcile = [...rec.values()].sort((a, b) => a.month.localeCompare(b.month) || a.salesCode.localeCompare(b.salesCode));

  return { salesCodes, customers: [...customers.values()], requests, followUps, bookings, issues, skipped, reconcile, assumptions };
}

/** Dòng đối chiếu lệch (> 1.000đ) */
export const reconcileDiff = (r: ReconcileRow) =>
  Math.abs(r.sheetRevenue - r.appRevenue) > 1000 || Math.abs(r.sheetProfit - r.appProfit) > 1000 || Math.abs(r.sheetCommission - r.appCommission) > 1000;
