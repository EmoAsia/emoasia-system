import "server-only";
import { cache } from "react";
import { encryptSecret, encryptionAvailable, sha256 } from "../crypto";
import type { Query } from "../data/sql";
import { ratesAt } from "../domain/commission";
import { todayISO } from "../domain/dates";
import type { Settings, User } from "../domain/types";
import { canManageHR } from "./access";
import { ruleAt } from "./calendar";
import {
  CONTRACT_SUFFIX, SECRET_VARS, autoValues, isBlank, lastLabor, maskValues, mergeSections, missingVars, termOf, varsIn, withOverrides,
  type ContractInfo, type ContractKind, type ContractRow, type ContractSection, type ContractTemplate, type MergedSection, type SectionEdit, type Values,
} from "./contract";
import { salaryAt, type Employee } from "./domain";
import { loadProfile, openSecret } from "./private";
import { hrSql, hrUpdate, list, loadEmployees, loadSalaries } from "./repo";

const COLS = "id, employee_id, template_id, kind, number, parent_id, doc_date, start_date, end_date, term_months, status, signed_on, scan_url, note, frozen -> 'values' AS signed_values";

export const loadContracts = (q: Query) => list<ContractRow>(q, `SELECT ${COLS} FROM app.hr_contract ORDER BY doc_date DESC, created_at DESC`);
export const loadTemplates = (q: Query) => list<ContractTemplate>(q, "SELECT id, kind, name, sections, departments, active, sort FROM app.hr_contract_template ORDER BY sort, name");
const loadSettings = async (q: Query) => ((await q<{ value: Settings }>("SELECT value FROM app.setting WHERE id = 1"))[0]?.value ?? {}) as Partial<Settings>;
/** Mẫu và danh sách hợp đồng — chỉ trang Nhân viên, Của tôi và Mẫu nội dung đọc */
export const contractLists = cache(async () => {
  const { query: q } = await hrSql();
  const [contracts, templates, settings] = await Promise.all([loadContracts(q), loadTemplates(q), loadSettings(q)]);
  return { contracts, templates, settings: settings.contract ?? {} };
});

/** Hợp đồng kèm phần sửa riêng và bản chụp */
export interface FullContract extends ContractRow {
  vars: Values;
  varsSecret?: string;
  edits: Record<string, SectionEdit>;
  frozen?: { sections: ContractSection[]; values: Values };
  frozenSecret?: string;
}
export const loadContract = async (q: Query, id: string, lock = false): Promise<FullContract | undefined> =>
  (await list<FullContract>(q, `SELECT ${COLS}, vars, vars_secret, edits, frozen, frozen_secret FROM app.hr_contract WHERE id = $1 ${lock ? "FOR UPDATE" : ""}`, [id]))[0];

export const secretsOf = (enc?: string): Values => { const s = openSecret(enc); return s ? JSON.parse(s) : {}; };

/** Giá trị tự điền cho một hợp đồng (đã ghi hoặc xem thử): hồ sơ, lương, tài khoản sales, quy định, thông số công ty */
export async function valuesFor(q: Query, employee: Employee, c: ContractInfo & { id?: string; parentId?: string }) {
  const [profile, employees, salaries, contracts, settings] = [await loadProfile(q, employee.id), await loadEmployees(q), await loadSalaries(q), await loadContracts(q), await loadSettings(q)];
  const [u] = employee.userId ? await q<Pick<User, "rateSolo" | "ratePairMain" | "ratePairSub" | "rateHistory">>(`SELECT rate_solo::float8 AS "rateSolo", rate_pair_main::float8 AS "ratePairMain", rate_pair_sub::float8 AS "ratePairSub", rate_history AS "rateHistory" FROM app.app_user WHERE id = $1`, [employee.userId]) : [];
  const levels = salaries.filter((s) => s.employeeId === employee.id), parent = contracts.find((x) => x.id === c.parentId);
  const previous = lastLabor(contracts.filter((x) => x.id !== c.id), employee.id);
  const term = termOf({ contract: c, employee, previousEnd: previous?.endDate, parentStart: parent?.startDate, salaryFrom: levels[0]?.fromMonth });
  const start = term.start ?? todayISO(), month = start.slice(0, 7), at = u && ratesAt(u, start);
  const auto = autoValues({
    contract: c, term, parent, employee, profile, managerName: employees.find((e) => e.id === employee.managerId)?.fullName, level: salaryAt(levels, employee.id, month),
    rates: at && { solo: at.solo * 100, main: at.main * 100, support: at.support * 100 }, // tài khoản lưu 0,08 = 8%
    settings: settings.contract ?? {}, company: { name: settings.companyName, address: settings.companyAddress, phone: settings.companyPhone }, rule: ruleAt(settings.hr ?? {}, month),
  });
  return { auto, term, locked: !!profile.locked, previous };
}

export interface ContractView {
  contract: FullContract;
  employee: Employee;
  template: ContractTemplate;
  sections: MergedSection[];
  /** Giá trị tự điền (hồ sơ, quy định) và giá trị cuối sau khi sửa riêng */
  auto: Values;
  values: Values;
  overridden: string[];
  missing: string[];
  term: { start?: string; end?: string };
  /** Có CCCD / số tài khoản mà môi trường này không đọc được */
  locked: boolean;
  /** Dấu vân của nội dung đang hiện: bấm Đã ký mà nội dung vừa đổi thì báo tải lại */
  print: string;
}

/** Nháp: ghép mẫu, hồ sơ, quy định hiện tại. Đã ký: chỉ đọc bản chụp */
export async function viewContract(q: Query, id: string, lock = false): Promise<ContractView | undefined> {
  const contract = await loadContract(q, id, lock);
  if (!contract) return undefined;
  const employee = (await loadEmployees(q)).find((e) => e.id === contract.employeeId)!, template = (await loadTemplates(q)).find((t) => t.id === contract.templateId)!;
  const of = (sections: MergedSection[], auto: Values, values: Values, x: Pick<ContractView, "term" | "overridden" | "locked">): ContractView => {
    const used = varsIn(sections);
    return { contract, employee, template, sections, auto, values, missing: missingVars(sections, values), print: sha256(JSON.stringify([contract.number, sections.map((s) => [s.title, s.body, s.align]), used.map((k) => [k, values[k] ?? null])])), ...x };
  };
  if (contract.frozen) {
    const values = { ...contract.frozen.values, ...secretsOf(contract.frozenSecret) };
    return of(contract.frozen.sections, values, values, { term: { start: contract.startDate, end: contract.endDate }, overridden: [], locked: !!contract.frozenSecret && !openSecret(contract.frozenSecret) });
  }
  const { auto, term, locked } = await valuesFor(q, employee, contract), vars = { ...contract.vars, ...secretsOf(contract.varsSecret) };
  return of(mergeSections(template.sections, contract.edits), auto, withOverrides(auto, vars), { term, overridden: Object.keys(vars), locked: locked || (!!contract.varsSecret && !openSecret(contract.varsSecret)) });
}

/** Chụp lời văn và giá trị đang hiện, chuyển sang Đã ký; CCCD và số tài khoản nằm riêng, mã hoá. Không có khoá mã hoá thì không ghi gì, trả false */
export async function freezeContract(q: Query, v: ContractView, signedOn: string, scanUrl?: string): Promise<boolean> {
  const sections = v.sections.filter((s) => !isBlank(s)).map(({ id, title, align, body }) => ({ id, title, align, body }));
  const used = varsIn(sections).filter((k) => v.values[k] !== undefined), pick = (secret: boolean) => Object.fromEntries(used.filter((k) => SECRET_VARS.has(k) === secret).map((k) => [k, v.values[k]]));
  const secrets = pick(true), any = Object.keys(secrets).length > 0;
  if (any && !encryptionAvailable()) return false;
  await hrUpdate(q, "hr_contract", v.contract.id, {
    status: "SIGNED", signedOn, scanUrl, startDate: v.term.start, endDate: v.term.end ?? null, frozen: JSON.stringify({ sections, values: pick(false) }), frozenSecret: any ? encryptSecret(JSON.stringify(secrets)) : null,
    vars: "{}", varsSecret: null, edits: "{}",
  });
  return true;
}

/** Quản lý / Quản trị xem mọi hợp đồng; nhân viên chỉ xem hợp đồng đã ký của mình, số giấy tờ che bớt. Người khác: undefined */
export async function contractFor(user: User, id: string): Promise<(ContractView & { manage: boolean }) | undefined> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const v = await viewContract((await hrSql()).query, id);
  if (!v) return undefined;
  if (canManageHR(user)) return { ...v, manage: true };
  if (!user.active || v.employee.userId !== user.id || v.contract.status !== "SIGNED") return undefined;
  const values = maskValues(v.values);
  // Bản chụp gốc có số đầy đủ: không để lọt xuống trang của nhân viên
  return { ...v, values, auto: values, contract: { ...v.contract, varsSecret: undefined, frozenSecret: undefined, note: undefined }, manage: false };
}

/** Số kế tiếp trong năm; phụ lục dùng chung một dãy số */
export async function nextNumber(q: Query, kind: ContractKind, year: string): Promise<string> {
  await q("SELECT pg_advisory_xact_lock(hashtext('hr_contract_number'))");
  const suffix = CONTRACT_SUFFIX[kind];
  const [r] = await q<{ n: number | null }>("SELECT max(split_part(number, '/', 1)::int) AS n FROM app.hr_contract WHERE number ~ $1", [`^\\d{1,6}/${year}/${suffix}$`]);
  return `${String(Number(r?.n ?? 0) + 1).padStart(2, "0")}/${year}/${suffix}`;
}
