/**
 * Hợp đồng nhân viên (hàm thuần): mẫu gồm các điều khoản có biến {{…}}, giá trị biến lấy theo thứ tự sửa riêng > hồ sơ > quy định / thông số công ty.
 * Ký rồi thì chỉ đọc bản chụp. Màn hình, bản in và file Word cùng dựng từ `docBlocks`.
 */
import { diffDays, fmtDate } from "../domain/dates";
import { richInline } from "../domain/program";
import { lastDayOf, shiftDay, shiftMonth, type HrRule } from "./calendar";
import { DEPARTMENT_LABEL, type Department, type Employee, type ISODate, type SalaryLevel } from "./domain";

export const CONTRACT_KINDS = ["PROBATION", "LABOR", "COMMISSION", "OTHER"] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];
export const CONTRACT_KIND_LABEL: Record<ContractKind, string> = { PROBATION: "Hợp đồng thử việc", LABOR: "Hợp đồng lao động", COMMISSION: "Phụ lục hoa hồng", OTHER: "Phụ lục, văn bản khác" };
/** Đuôi số hợp đồng: 03/2027/HĐLĐ */
export const CONTRACT_SUFFIX: Record<ContractKind, string> = { PROBATION: "HĐTV", LABOR: "HĐLĐ", COMMISSION: "PLHĐ", OTHER: "PLHĐ" };
export const isAnnex = (k: ContractKind) => k === "COMMISSION" || k === "OTHER";

export type ContractStatus = "DRAFT" | "SIGNED" | "CANCELLED";
export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = { DRAFT: "Nháp", SIGNED: "Đã ký", CANCELLED: "Đã huỷ" };

/* ---------------- Lời văn ---------------- */

/** Một điều khoản. `body`: mỗi dòng một đoạn; "1. …" danh sách đánh số, "- …" gạch đầu dòng, "| a | b |" hàng của bảng, **đậm**, *nghiêng*, {{biến}} */
export interface ContractSection { id: string; title?: string; align?: "center" | "right"; body: string }
export type SectionText = Pick<ContractSection, "title" | "body">;
/** Lời văn sửa riêng; `base` = lời của mẫu lúc sửa, khác mẫu hiện tại thì mẫu đã đổi sau đó */
export type SectionEdit = SectionText & { base: SectionText };

export interface ContractTemplate { id: string; kind: ContractKind; name: string; sections: ContractSection[]; departments: Department[]; active: boolean; sort: number }

/** Dòng trống ở cuối, khoảng trắng thừa không tính là khác nhau */
const tidy = (s?: string) => (s ?? "").split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
export const sameText = (a: SectionText, b: SectionText) => tidy(a.title) === tidy(b.title) && tidy(a.body) === tidy(b.body);
export const isBlank = (s: SectionText) => !tidy(s.title) && !tidy(s.body);
export const sectionName = (s: SectionText) => (tidy(s.title) || tidy(s.body).split("\n")[0] || "Điều khoản trống").replace(/\*\*|[{}|]/g, "").trim().slice(0, 60);

export interface MergedSection extends ContractSection {
  /** Lời của mẫu, khi điều này đã sửa riêng */
  original?: SectionText;
  /** Mẫu đổi sau khi sửa riêng */
  stale?: boolean;
  /** Mẫu không còn điều này, giữ lại vì đã sửa riêng */
  dropped?: boolean;
}
/** Mẫu hiện tại + phần sửa riêng. Điều đã bị bỏ khỏi mẫu mà có sửa riêng thì vẫn giữ, đặt trước phần ký tên */
export function mergeSections(sections: ContractSection[], edits: Record<string, SectionEdit>): MergedSection[] {
  const out: MergedSection[] = sections.map((s) => {
    const e = edits[s.id];
    return e ? { ...s, title: e.title, body: e.body, original: { title: s.title, body: s.body }, stale: !sameText(e.base, s) } : s;
  });
  const gone = Object.entries(edits).filter(([id, e]) => !sections.some((s) => s.id === id) && !isBlank(e)).map(([id, e]): MergedSection => ({ id, title: e.title, body: e.body, original: { body: "" }, dropped: true }));
  if (gone.length) out.splice(Math.max(0, out.length - 1), 0, ...gone);
  return out;
}

/* ---------------- Dựng tài liệu ---------------- */

export interface Inline { text: string; b?: boolean; i?: boolean; /** Chữ này là giá trị của biến */ key?: string; missing?: boolean }
export type DocBlock =
  | ({ kind: "title" } | { kind: "heading" } | { kind: "p" }) & { align?: "center" | "right"; text: Inline[] }
  | ({ kind: "ol" } | { kind: "ul" }) & { items: Inline[][] }
  /** `sign`: bảng ký tên (có hàng trống chừa chỗ ký), không kẻ khung */
  | { kind: "table"; rows: Inline[][][]; sign: boolean };

export const BLANK = "……";
const VAR = /\{\{\s*(\w+)\s*\}\}/g;
export type Values = Record<string, string | undefined>;

export const varsIn = (sections: SectionText[]): string[] => [...new Set(sections.flatMap((s) => [...`${s.title ?? ""}\n${s.body}`.matchAll(VAR)].map((m) => m[1])))];

function inline(line: string, values: Values, b?: boolean): Inline[] {
  return richInline(line).flatMap((x) => {
    const mark = { ...(x.b || b ? { b: true } : {}), ...(x.i ? { i: true } : {}) }, out: Inline[] = [];
    let at = 0;
    for (const m of x.text.matchAll(VAR)) {
      if (m.index > at) out.push({ text: x.text.slice(at, m.index), ...mark });
      const v = values[m[1]];
      out.push({ text: v ?? BLANK, key: m[1], ...(v === undefined ? { missing: true } : {}), ...mark });
      at = m.index + m[0].length;
    }
    if (at < x.text.length) out.push({ text: x.text.slice(at), ...mark });
    return out;
  });
}

const cells = (line: string) => line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

export function docBlocks(s: ContractSection, values: Values): DocBlock[] {
  const out: DocBlock[] = [], align = s.align ? { align: s.align } : {};
  if (tidy(s.title)) out.push({ kind: s.align === "center" ? "title" : "heading", ...align, text: inline(tidy(s.title), values) });
  const lines = s.body.split("\n").map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith("|")) {
      const raw: string[][] = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) raw.push(cells(lines[i]));
      i--;
      const width = Math.max(...raw.map((r) => r.length));
      out.push({ kind: "table", sign: raw.some((r) => r.every((c) => !c)), rows: raw.map((r, n) => Array.from({ length: width }, (_, c) => inline(r[c] ?? "", values, n === 0))) });
      continue;
    }
    const li = l.match(/^(\d+[.)]|[-•])\s+(.*)$/), kind = li && (/^\d/.test(li[1]) ? "ol" : "ul");
    if (!li || !kind) { out.push({ kind: "p", ...align, text: inline(l, values) }); continue; }
    const last = out.at(-1);
    if (last?.kind === kind) last.items.push(inline(li[2], values));
    else out.push({ kind, items: [inline(li[2], values)] });
  }
  return out;
}

/** So chữ theo từng từ, dòng mới giữ nguyên: phần bỏ (del) và phần thêm (add) */
export function wordDiff(a: string, b: string): { text: string; op?: "add" | "del" }[] {
  const split = (s: string) => tidy(s).split(/(\s+)/).filter(Boolean), x = split(a), y = split(b);
  const lcs = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: { text: string; op?: "add" | "del" }[] = [];
  const push = (text: string, op?: "add" | "del") => { const last = out.at(-1); if (last && last.op === op) last.text += text; else out.push({ text, ...(op ? { op } : {}) }); };
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { push(x[i]); i++; j++; }
    else if (i < x.length && (j >= y.length || lcs[i + 1][j] >= lcs[i][j + 1])) push(x[i++], "del");
    else push(y[j++], "add");
  }
  return out;
}

/* ---------------- Thông số hợp đồng ---------------- */

/** Thông số kinh doanh › Nhân sự › Hợp đồng lao động (app.setting → "contract"). Trống = chưa điền, hợp đồng báo Còn thiếu */
export interface ContractSettings {
  legalName?: string;
  companyTaxCode?: string;
  legalAddress?: string;
  legalPhone?: string;
  rep?: string;
  repTitle?: string;
  proxy?: string;
  signPlace?: string;
  workPlace?: string;
  workFrom?: string;
  workTo?: string;
  lunchFrom?: string;
  lunchTo?: string;
  /** Gửi đơn nghỉ trước bao nhiêu ngày làm việc */
  leaveNotice?: number;
  /** Bảo mật bao nhiêu tháng sau khi nghỉ việc */
  secrecyMonths?: number;
  /** Nhắc Quản lý trước khi hết thử việc / hết hạn hợp đồng bao nhiêu ngày */
  probationNotice?: number;
  expiryNotice?: number;
}
export const DEFAULT_NOTICE = { probationNotice: 7, expiryNotice: 30 };

/* ---------------- Biến ---------------- */

/** Thông tin cá nhân của hồ sơ, đọc riêng khi cần (không nằm trong `Employee`) */
export interface EmployeeProfile {
  birthDate?: ISODate;
  gender?: "M" | "F";
  phone?: string;
  address?: string;
  taxCode?: string;
  socialInsuranceNo?: string;
  idIssuedOn?: ISODate;
  idNumber?: string;
  bankAccount?: string;
  /** Có số đã lưu nhưng môi trường này không có khoá để đọc */
  locked?: boolean;
}

export type VarGroup = "CONTRACT" | "EMPLOYEE" | "COMPANY" | "RULE";
export const VAR_GROUP_LABEL: Record<VarGroup, string> = { CONTRACT: "Hợp đồng", EMPLOYEE: "Nhân viên", COMPANY: "Công ty", RULE: "Quy định" };
/** Điền thiếu thì ghi vào đâu: cột hồ sơ, thông số hợp đồng; không có = sửa ở nơi khác (`from`) */
type Fill = { profile: string; type?: "date" | "gender" | "manager" } | { setting: keyof ContractSettings; type?: "time" | "int" };
export interface VarDef { key: string; label: string; group: VarGroup; fill?: Fill; /** Nơi sửa số gốc khi không điền ngay được */ from?: string; /** CCCD, số tài khoản: mã hoá, chỉ Quản lý / Quản trị thấy đủ */ secret?: true; /** Được để trống */ optional?: true }

const own = (key: string, label: string): VarDef => ({ key, label, group: "CONTRACT", from: "Thông tin hợp đồng" });
const emp = (key: string, label: string, profile: string, type?: "date" | "gender" | "manager", more: Partial<VarDef> = {}): VarDef => ({ key, label, group: "EMPLOYEE", fill: { profile, type }, ...more });
const pay = (key: string, label: string): VarDef => ({ key, label, group: "EMPLOYEE", from: "Lương" });
const com = (key: string, label: string, setting: keyof ContractSettings, more: Partial<VarDef> = {}): VarDef => ({ key, label, group: "COMPANY", fill: { setting }, ...more });
const set = (key: string, label: string, setting: keyof ContractSettings, type?: "time" | "int"): VarDef => ({ key, label, group: "RULE", fill: { setting, type } });
const rule = (key: string, label: string): VarDef => ({ key, label, group: "RULE", from: "Thông số kinh doanh › Nhân sự" });
const rate = (key: string, label: string): VarDef => ({ key, label, group: "EMPLOYEE", from: "Quản trị › Người dùng" });

export const CONTRACT_VARS: VarDef[] = [
  own("contract_no", "Số hợp đồng"), own("sign_date", "Ngày lập"), own("start_date", "Ngày bắt đầu"), own("end_date", "Ngày kết thúc"), own("term", "Thời hạn"),
  own("parent_no", "Số hợp đồng chính"), own("parent_date", "Ngày hợp đồng chính"),
  emp("full_name", "Họ tên", "fullName"), emp("birth_date", "Ngày sinh", "birthDate", "date"), emp("gender", "Giới tính", "gender", "gender"),
  emp("id_number", "Số CCCD", "idNumber", undefined, { secret: true }), emp("id_issued_on", "Ngày cấp CCCD", "idIssuedOn", "date"), emp("address", "Nơi cư trú", "address"), emp("phone", "Điện thoại", "phone"), emp("email", "Email", "email"),
  emp("tax_code", "Mã số thuế", "taxCode"), emp("social_insurance_no", "Số sổ BHXH", "socialInsuranceNo"),
  emp("bank_account", "Số tài khoản", "bankAccount", undefined, { secret: true }), emp("bank_name", "Ngân hàng", "bankName"),
  emp("title", "Chức danh", "title"), { key: "department", label: "Phòng ban", group: "EMPLOYEE", from: "Hồ sơ nhân viên" }, emp("manager", "Quản lý trực tiếp", "managerId", "manager"),
  pay("base_salary", "Lương cơ bản"), pay("probation_salary", "Lương thử việc"), pay("insurance_base", "Lương đóng bảo hiểm"), pay("allowance", "Phụ cấp cố định"),
  { key: "probation_days", label: "Số ngày thử việc", group: "EMPLOYEE", from: "Hồ sơ nhân viên" }, { key: "probation_pct", label: "Lương thử việc (%)", group: "EMPLOYEE", from: "Hồ sơ nhân viên" },
  rate("rate_solo", "Hoa hồng làm một mình (%)"), rate("rate_main", "Hoa hồng có hỗ trợ (%)"), rate("rate_support", "Hoa hồng hỗ trợ (%)"),
  com("company_name", "Tên công ty", "legalName"), com("company_tax_code", "Mã số doanh nghiệp", "companyTaxCode"), com("company_address", "Địa chỉ", "legalAddress"), com("company_phone", "Điện thoại công ty", "legalPhone"),
  com("company_rep", "Người đại diện", "rep"), com("company_rep_title", "Chức vụ người đại diện", "repTitle"), com("company_proxy", "Giấy uỷ quyền", "proxy", { optional: true }),
  com("sign_place", "Nơi ký", "signPlace"), com("work_place", "Địa điểm làm việc", "workPlace"),
  set("work_from", "Giờ vào làm", "workFrom", "time"), set("work_to", "Giờ tan làm", "workTo", "time"), set("lunch_from", "Nghỉ trưa từ", "lunchFrom", "time"), set("lunch_to", "Nghỉ trưa đến", "lunchTo", "time"), rule("work_hours", "Số giờ mỗi ngày"),
  rule("sat_off", "Số thứ 7 nghỉ mỗi tháng"), rule("sat_shift", "Thứ 7 làm cả ngày / buổi sáng"), rule("sat_work", "Công của 1 thứ 7"), rule("sat_deadline", "Hạn đăng ký thứ 7"), rule("pay_day", "Ngày trả lương"),
  rule("leave_per_year", "Phép năm (ngày)"), rule("leave_per_month", "Phép mỗi tháng (ngày)"), rule("leave_cutoff", "Mốc tính phép tháng đầu"), rule("leave_expiry", "Hạn dùng phép năm cũ"), rule("seniority_years", "Số năm thêm 1 ngày phép"), rule("probation_leave", "Phép trong thử việc"),
  set("leave_notice", "Báo trước khi nghỉ (ngày làm việc)", "leaveNotice", "int"), set("secrecy_months", "Bảo mật sau nghỉ việc (tháng)", "secrecyMonths", "int"), rule("leaver_pct", "Hoa hồng tour về sau khi nghỉ việc (%)"),
];
export const VAR_BY_KEY = new Map(CONTRACT_VARS.map((v) => [v.key, v]));
export const SECRET_VARS: ReadonlySet<string> = new Set(CONTRACT_VARS.filter((v) => v.secret).map((v) => v.key));
/** Biến gắn với cột của hợp đồng (số, ngày, hợp đồng chính): sửa ở Thông tin hợp đồng, không sửa riêng thành chữ */
export const isOwnVar = (key: string) => VAR_BY_KEY.get(key)?.group === "CONTRACT";

/** Hợp đồng đã ghi: các cột quyết định số, ngày */
export interface ContractInfo { kind: ContractKind; number: string; docDate: ISODate; startDate?: ISODate; endDate?: ISODate; termMonths?: number }

/** Hết hạn sau n tháng: ngày liền trước ngày tương ứng; tháng cuối không có ngày đó thì hết ngày cuối tháng */
export function termEnd(start: ISODate, months: number): ISODate {
  const m = shiftMonth(start.slice(0, 7), months), day = `${m}-${start.slice(8)}`;
  return day > lastDayOf(m) ? lastDayOf(m) : shiftDay(day, -1);
}
/** Số tháng tròn của một khoảng; lẻ ngày thì undefined */
export function wholeMonths(start: ISODate, end: ISODate): number | undefined {
  for (let n = 1; n <= 36; n++) { const e = termEnd(start, n); if (e === end) return n; if (e > end) return undefined; }
}
export const MAX_TERM = 36;
/** Số lần ký xác định thời hạn; sau đó phải ký không xác định thời hạn (Điều 20 BLLĐ) */
export const MAX_FIXED_TERMS = 2;

export interface TermInput {
  contract: Pick<ContractInfo, "kind" | "startDate" | "endDate" | "termMonths" | "docDate">;
  employee: Pick<Employee, "startDate" | "probationEnd">;
  /** Hợp đồng lao động đã ký gần nhất, và ngày bắt đầu của hợp đồng chính (phụ lục) */
  previousEnd?: ISODate;
  parentStart?: ISODate;
  /** Tháng áp dụng mức lương mới nhất — phụ lục thay đổi hợp đồng */
  salaryFrom?: string;
}
/** Ngày bắt đầu / kết thúc: ghi trên hợp đồng thì theo đó, trống thì tính theo hồ sơ */
export function termOf({ contract: c, employee: e, previousEnd, parentStart, salaryFrom }: TermInput): { start?: ISODate; end?: ISODate } {
  if (c.kind === "PROBATION") return { start: c.startDate ?? e.startDate, end: c.endDate ?? e.probationEnd };
  if (c.kind === "LABOR") {
    const start = c.startDate ?? (previousEnd ? shiftDay(previousEnd, 1) : e.probationEnd ? shiftDay(e.probationEnd, 1) : e.startDate);
    return { start, end: c.termMonths === undefined ? c.endDate : c.termMonths && start ? termEnd(start, c.termMonths) : undefined };
  }
  const from = c.kind === "OTHER" && salaryFrom ? `${salaryFrom}-01` : undefined;
  return { start: c.startDate ?? (from && (!parentStart || from > parentStart) ? from : (parentStart ?? c.docDate)) };
}

export interface ValueInput {
  contract: ContractInfo;
  term: { start?: ISODate; end?: ISODate };
  parent?: { number: string; docDate: ISODate };
  employee: Employee;
  profile: EmployeeProfile;
  managerName?: string;
  level?: SalaryLevel;
  /** Tỷ lệ hoa hồng của tài khoản, tính bằng % */
  rates?: { solo: number; main: number; support: number };
  settings: ContractSettings;
  /** Thông tin công ty trên invoice, dùng khi chưa điền phần pháp lý */
  company: { name?: string; address?: string; phone?: string };
  rule: HrRule;
}

const num = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
const longDate = (d: ISODate) => `ngày ${d.slice(8)} tháng ${d.slice(5, 7)} năm ${d.slice(0, 4)}`;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Khoản của hợp đồng phải lập phụ lục khi đổi: chức danh, lương, phụ cấp */
export const jobValues = (e: Pick<Employee, "title">, l?: SalaryLevel) => ({
  title: e.title?.trim() || undefined, base_salary: l?.baseSalary ? num(l.baseSalary) : undefined, insurance_base: l?.insuranceBase ? num(l.insuranceBase) : undefined,
  allowance: l && (l.allowance ? `${num(l.allowance)} đồng/tháng${l.allowanceNote ? `, gồm ${l.allowanceNote}` : ""}` : "không có"),
}) satisfies Values;

/** Giá trị tự điền của mọi biến; thiếu dữ liệu thì undefined */
export function autoValues(i: ValueInput): Values {
  const { contract: c, term, employee: e, profile: p, level: l, rule: r, settings: s } = i;
  const date = (d?: ISODate) => (d ? fmtDate(d) : undefined), text = (v?: string) => v?.trim() || undefined;
  const months = term.start && term.end ? wholeMonths(term.start, term.end) : undefined;
  const hours = s.workFrom && s.workTo && s.lunchFrom && s.lunchTo ? (minutes(s.workTo) - minutes(s.workFrom) - (minutes(s.lunchTo) - minutes(s.lunchFrom))) / 60 : undefined;
  return {
    contract_no: text(c.number), sign_date: longDate(c.docDate), start_date: date(term.start), end_date: date(term.end),
    term: !term.start ? undefined : c.kind === "LABOR" && c.termMonths === 0 ? `không xác định thời hạn, từ ngày ${fmtDate(term.start)}`
      : term.end ? `xác định thời hạn${months ? ` ${months} tháng` : ""}, từ ngày ${fmtDate(term.start)} đến hết ngày ${fmtDate(term.end)}` : undefined,
    parent_no: i.parent?.number, parent_date: date(i.parent?.docDate),
    full_name: text(e.fullName), birth_date: date(p.birthDate), gender: p.gender && (p.gender === "M" ? "Nam" : "Nữ"), id_number: text(p.idNumber), id_issued_on: date(p.idIssuedOn), address: text(p.address), phone: text(p.phone), email: text(e.email),
    tax_code: text(p.taxCode), social_insurance_no: text(p.socialInsuranceNo), bank_account: text(p.bankAccount), bank_name: text(e.bankName), ...jobValues(e, l), department: DEPARTMENT_LABEL[e.department], manager: text(i.managerName),
    probation_salary: l?.baseSalary ? num(Math.round((l.baseSalary * e.probationRate) / 100)) : undefined,
    probation_days: num(e.startDate && e.probationEnd ? diffDays(e.startDate, e.probationEnd) + 1 : r.probationDays), probation_pct: num(e.probationRate),
    rate_solo: i.rates && num(i.rates.solo), rate_main: i.rates && num(i.rates.main), rate_support: i.rates && num(i.rates.support),
    company_name: text(s.legalName) ?? text(i.company.name), company_tax_code: text(s.companyTaxCode), company_address: text(s.legalAddress) ?? text(i.company.address), company_phone: text(s.legalPhone) ?? text(i.company.phone),
    company_rep: text(s.rep), company_rep_title: text(s.repTitle), company_proxy: text(s.proxy) ?? "không có", sign_place: text(s.signPlace), work_place: text(s.workPlace) ?? text(s.legalAddress) ?? text(i.company.address),
    work_from: s.workFrom, work_to: s.workTo, lunch_from: s.lunchFrom, lunch_to: s.lunchTo, work_hours: hours === undefined ? undefined : num(hours),
    sat_off: num(r.satOff), sat_shift: r.satWork < 1 ? "buổi sáng" : "cả ngày", sat_work: num(r.satWork), sat_deadline: num(r.satDeadline), pay_day: num(r.payDay),
    leave_per_year: num(r.leavePerMonth * 12), leave_per_month: num(r.leavePerMonth), leave_cutoff: num(r.leaveCutoff), leave_expiry: `${lastDayOf(`2027-${String(r.leaveExpiryMonth).padStart(2, "0")}`).slice(8)}/${r.leaveExpiryMonth}`,
    seniority_years: r.seniorityYears ? num(r.seniorityYears) : undefined, probation_leave: r.probationLeave ? "được cộng phép năm như nhân viên chính thức" : "chưa giải quyết phép năm",
    leave_notice: s.leaveNotice === undefined ? undefined : num(s.leaveNotice), secrecy_months: s.secrecyMonths === undefined ? undefined : num(s.secrecyMonths), leaver_pct: num(r.leaverPct),
  };
}

/** Sửa riêng thắng giá trị tự điền */
export const withOverrides = (auto: Values, vars: Values): Values => ({ ...auto, ...Object.fromEntries(Object.entries(vars).filter(([k, v]) => v?.trim() && VAR_BY_KEY.has(k) && !isOwnVar(k))) });
/** Biến có trong lời văn mà chưa có giá trị (gồm cả biến gõ sai tên) */
export const missingVars = (sections: SectionText[], values: Values): string[] => varsIn(sections).filter((k) => values[k] === undefined);

/** Che số giấy tờ, chỉ để 4 số cuối */
export const maskSecret = (v: string) => `${"•".repeat(Math.max(4, v.length - 4))}${v.length > 6 ? v.slice(-4) : ""}`;
export const maskValues = (v: Values): Values => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x && SECRET_VARS.has(k) ? maskSecret(x) : x]));

/* ---------------- Theo dõi hợp đồng ---------------- */

export interface ContractRow extends ContractInfo {
  id: string;
  employeeId: string;
  templateId: string;
  parentId?: string;
  status: ContractStatus;
  signedOn?: ISODate;
  scanUrl?: string;
  note?: string;
  /** Giá trị trên bản đã ký (không gồm CCCD, số tài khoản) */
  signedValues?: Values;
}
export const isOpenEnded = (c: Pick<ContractInfo, "kind" | "termMonths">) => c.kind === "LABOR" && c.termMonths === 0;
/** Thời hạn của hợp đồng đã ký, ngắn để đặt trong bảng */
export const contractPeriod = (c: Pick<ContractInfo, "kind" | "startDate" | "endDate" | "termMonths">) => (isAnnex(c.kind) ? `Từ ${fmtDate(c.startDate)}` : isOpenEnded(c) ? "Không thời hạn" : c.endDate ? `Tới ${fmtDate(c.endDate)}` : "");
const byStart = (a: ContractRow, b: ContractRow) => (a.startDate ?? "").localeCompare(b.startDate ?? "");
const signed = (cs: ContractRow[], employeeId: string, kind: ContractKind) => cs.filter((c) => c.employeeId === employeeId && c.status === "SIGNED" && c.kind === kind).sort(byStart);
/** Hợp đồng lao động đã ký mới nhất */
export const lastLabor = (cs: ContractRow[], employeeId: string) => signed(cs, employeeId, "LABOR").at(-1);
/** Đã ký bao nhiêu lần xác định thời hạn */
export const fixedTerms = (cs: ContractRow[], employeeId: string) => signed(cs, employeeId, "LABOR").filter((c) => !isOpenEnded(c)).length;

export interface Drift { key: string; label: string; from: string; to: string }
/** Hồ sơ hiện tại (theo mức lương mới nhất, kể cả mức áp dụng tháng sau) khác hợp đồng lao động đã ký, tính cả phụ lục đã ký sau đó */
export function contractDrift(cs: ContractRow[], e: Pick<Employee, "id" | "title">, levels: SalaryLevel[]): Drift[] {
  const main = lastLabor(cs, e.id);
  if (!main) return [];
  const now: Values = jobValues(e, levels.filter((l) => l.employeeId === e.id).sort((a, b) => a.fromMonth.localeCompare(b.fromMonth)).at(-1));
  const chain = [main, ...cs.filter((c) => c.parentId === main.id && c.status === "SIGNED").sort(byStart)];
  return Object.keys(now).flatMap((key) => {
    const from = chain.filter((c) => c.signedValues && key in c.signedValues).at(-1)?.signedValues?.[key], to = now[key];
    return from && from !== to ? [{ key, label: VAR_BY_KEY.get(key)!.label, from, to: to ?? "chưa có" }] : [];
  });
}

export interface ContractAlert { kind: "PROBATION" | "EXPIRING" | "EXPIRED"; text: string }
/** Việc phải làm của một người: sắp hết thử việc, hợp đồng sắp hết / đã hết hạn mà chưa ký tiếp */
export function contractAlert(e: Pick<Employee, "id" | "probationEnd" | "endDate">, cs: ContractRow[], today: ISODate, s: ContractSettings): ContractAlert | undefined {
  if (e.endDate && e.endDate < today) return undefined;
  const last = lastLabor(cs, e.id), leavesBy = (d: ISODate) => !!e.endDate && e.endDate <= d;
  if (!last) {
    const end = e.probationEnd, soon = shiftDay(today, s.probationNotice ?? DEFAULT_NOTICE.probationNotice);
    if (!end || end > soon || leavesBy(end)) return undefined;
    if (end >= today) return { kind: "PROBATION", text: `Hết thử việc ${fmtDate(end)}` };
    // Người vào làm từ trước khi dùng mục này thì không nhắc chuyện thử việc đã qua lâu
    const recent = signed(cs, e.id, "PROBATION").length > 0 || end >= shiftDay(today, -(s.expiryNotice ?? DEFAULT_NOTICE.expiryNotice));
    return recent ? { kind: "EXPIRED", text: `Đã hết thử việc ${fmtDate(end)}` } : undefined;
  }
  const end = last.endDate;
  if (isOpenEnded(last) || !end || leavesBy(end)) return undefined;
  if (end < today) return { kind: "EXPIRED", text: `Hết hạn ${fmtDate(end)}` };
  return end <= shiftDay(today, s.expiryNotice ?? DEFAULT_NOTICE.expiryNotice) ? { kind: "EXPIRING", text: `Sắp hết hạn ${fmtDate(end)}` } : undefined;
}

/** Loại hợp đồng nên lập tiếp cho một người */
export function nextKind(e: Pick<Employee, "id" | "probationEnd" | "kpiEligible">, cs: ContractRow[], today: ISODate, drift: Drift[]): ContractKind {
  const mine = cs.filter((c) => c.employeeId === e.id && c.status !== "CANCELLED"), labor = lastLabor(cs, e.id);
  if (!labor && e.probationEnd && e.probationEnd >= today && !mine.some((c) => c.kind === "PROBATION")) return "PROBATION";
  if (labor && drift.length) return "OTHER";
  if (labor && e.kpiEligible && !mine.some((c) => c.kind === "COMMISSION")) return "COMMISSION";
  return "LABOR";
}
/** Mẫu chọn sẵn: đúng phòng ban, rồi tới mẫu dùng cho mọi phòng */
export function defaultTemplate(ts: ContractTemplate[], kind: ContractKind, department: Department): ContractTemplate | undefined {
  const of = ts.filter((t) => t.active && t.kind === kind).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  return of.find((t) => t.departments.includes(department)) ?? of.find((t) => !t.departments.length) ?? of[0];
}
