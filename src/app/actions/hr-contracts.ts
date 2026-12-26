"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { encryptSecret, encryptionAvailable } from "@/lib/crypto";
import { audit } from "@/lib/data/repo";
import { patchSettings } from "@/lib/data/settings-store";
import { sql, type Query } from "@/lib/data/sql";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";
import { canEditPay, canManageHR } from "@/lib/hr/access";
import {
  CONTRACT_KINDS, MAX_FIXED_TERMS, MAX_TERM, SECRET_VARS, VAR_BY_KEY, fixedTerms, isAnnex, isBlank, isOwnVar, sameText, termEnd, varsIn, type ContractKind, type ContractSection, type ContractSettings, type SectionText,
} from "@/lib/hr/contract";
import { freezeContract, loadContracts, loadTemplates, nextNumber, secretsOf, viewContract, type ContractView } from "@/lib/hr/contract-data";
import { DEPARTMENTS } from "@/lib/hr/domain";
import { notifyHr } from "@/lib/hr/notify";
import { NO_KEY, loadProfile, profileChanges, profileCols, readProfile, secretBlocked } from "@/lib/hr/private";
import { hrInsert, hrSql, hrUpdate, loadEmployees } from "@/lib/hr/repo";
import { forbidWhileImpersonating, requireUser } from "@/lib/session";
import { numField } from "@/lib/zod-num";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string; id?: string };
type Bad = Pick<FormState, "error" | "fieldErrors">;

const only = { error: "Chỉ Quản trị / Quản lý" };
const uuid = z.string().uuid();
const dateOpt = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày")]).optional().transform((v) => v || undefined);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");
const fe = (e: z.ZodError) => Object.fromEntries([...e.issues].reverse().map((i) => [String(i.path[0]), i.message]));
const fields = (form: FormData) => Object.fromEntries([...form].filter(([, v]) => typeof v === "string")) as Record<string, string>;
const done = () => { revalidatePath("/hr", "layout"); revalidatePath("/templates", "layout"); revalidatePath("/settings"); };

/** Người lập hợp đồng: Quản lý / Quản trị, không lập cho chính mình (trừ Quản trị) */
async function hrUser(): Promise<User | Bad> {
  const me = await requireUser();
  return canManageHR(me) ? me : only;
}
const isBad = (x: object): x is Bad => "error" in x || "fieldErrors" in x;

/** Khoá hợp đồng, đọc lại rồi mới sửa: đã ký hoặc người khác vừa huỷ thì dừng */
async function onDraft(id: string, me: User, fn: (q: Query, v: ContractView) => Promise<Bad | void>): Promise<Bad | void> {
  if (!uuid.safeParse(id).success) return { error: "Không tìm thấy hợp đồng" };
  return (await hrSql()).tx(async (q) => {
    const v = await viewContract(q, id, true);
    if (!v) return { error: "Không tìm thấy hợp đồng" };
    if (!canEditPay(me, v.employee)) return { error: "Hợp đồng của chính bạn do Quản trị lập" };
    if (v.contract.status !== "DRAFT") return { error: "Hợp đồng đã ký, không sửa được. Cần đổi thì lập phụ lục" };
    return fn(q, v);
  });
}

/* ---------------- Mẫu ---------------- */

const SectionSchema = z.object({ title: z.string().trim().max(200, "Tối đa 200 chữ"), body: z.string().trim().max(10_000, "Tối đa 10.000 chữ"), align: z.enum(["", "center", "right"]).optional() });
type SectionInput = { title: string; body: string; align?: string };

/** Lời văn của một điều khoản: biến phải có trong danh sách, không thì hợp đồng in ra chỗ trống */
function readSection(data: SectionInput): { text: SectionText; align?: "center" | "right" } | Bad {
  const p = SectionSchema.safeParse(data);
  if (!p.success) return { fieldErrors: fe(p.error) };
  const text = { ...(p.data.title ? { title: p.data.title } : {}), body: p.data.body }, wrong = varsIn([text]).filter((k) => !VAR_BY_KEY.has(k));
  if (wrong.length) return { fieldErrors: { body: `Không có biến ${wrong.map((k) => `{{${k}}}`).join(", ")}` } };
  return { text, align: p.data.align || undefined };
}
const CHANGED = "Người khác vừa sửa điều này, đóng rồi mở lại";

const TemplateSchema = z.object({ name: z.string().trim().min(2, "Nhập tên mẫu").max(100), kind: z.enum(CONTRACT_KINDS), copyFrom: uuid.optional().or(z.literal("")), sort: numField("INT", { max: 9999 }) });

export async function saveContractTemplate(id: string | null, _: FormState, form: FormData): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const p = TemplateSchema.safeParse(fields(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const { name, kind, copyFrom, sort } = p.data, departments = form.getAll("departments").map(String).filter((d) => (DEPARTMENTS as readonly string[]).includes(d)), active = !!form.get("active");
  const { query: q } = await hrSql(), base = { name, departments: JSON.stringify(departments), active, sort: sort ?? 100, updatedById: me.id, updatedAt: new Date().toISOString() };
  let saved = id;
  if (id) {
    if (!(await loadTemplates(q)).some((t) => t.id === id)) return { error: "Không tìm thấy mẫu" };
    await hrUpdate(q, "hr_contract_template", id, base); // loại giữ nguyên: hợp đồng đã lập theo mẫu này
  } else {
    const from = copyFrom ? (await loadTemplates(q)).find((t) => t.id === copyFrom) : undefined;
    saved = await hrInsert(q, "hr_contract_template", { ...base, kind, sections: JSON.stringify(from?.sections ?? [{ id: "ten", align: "center", title: name.toUpperCase(), body: "" }]) });
  }
  await audit(me.id, "hr_contract_template", saved!, id ? "update" : "create", { name, kind, active, departments });
  done();
  return { ok: true, id: saved! };
}

/** Sửa danh sách điều khoản của mẫu trong một transaction */
async function editTemplate(id: string, action: string, fn: (s: ContractSection[]) => ContractSection[] | Bad): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const r = await (await hrSql()).tx(async (q): Promise<Bad | void> => {
    const [t] = uuid.safeParse(id).success ? await q<{ sections: ContractSection[] }>("SELECT sections FROM app.hr_contract_template WHERE id = $1 FOR UPDATE", [id]) : [];
    if (!t) return { error: "Không tìm thấy mẫu" };
    const next = fn(t.sections);
    if (!Array.isArray(next)) return next;
    await hrUpdate(q, "hr_contract_template", id, { sections: JSON.stringify(next), updatedById: me.id, updatedAt: new Date().toISOString() });
  });
  if (r) return r;
  await audit(me.id, "hr_contract_template", id, action);
  done();
  return { ok: true };
}

/** `sectionId` trống = thêm điều khoản mới ngay sau `after`; `was` = lời lúc mở form */
export async function saveTemplateSection(id: string, sectionId: string | null, after: string | null, was: SectionText | null, data: SectionInput): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const s = readSection(data);
  if (isBad(s)) return s;
  if (isBlank(s.text)) return { fieldErrors: { body: "Nhập nội dung" } };
  return editTemplate(id, "edit", (list) => {
    const i = sectionId ? list.findIndex((x) => x.id === sectionId) : -1;
    if (sectionId && (i < 0 || (was && !sameText(list[i], was)))) return { error: CHANGED };
    if (sectionId) return list.map((x, n) => (n === i ? { id: x.id, ...s.text, ...(s.align ? { align: s.align } : {}) } : x));
    const at = after ? list.findIndex((x) => x.id === after) + 1 : list.length;
    return [...list.slice(0, at), { id: randomUUID().slice(0, 8), ...s.text, ...(s.align ? { align: s.align } : {}) }, ...list.slice(at)];
  });
}

export async function moveTemplateSection(id: string, sectionId: string, by: -1 | 1): Promise<FormState> {
  return editTemplate(id, "edit", (list) => {
    const i = list.findIndex((x) => x.id === sectionId), j = i + (by < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= list.length) return { error: "Không chuyển được" };
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
}

export async function deleteTemplateSection(id: string, sectionId: string): Promise<FormState> {
  return editTemplate(id, "edit", (list) => (list.length > 1 ? list.filter((x) => x.id !== sectionId) : { error: "Mẫu phải còn ít nhất một điều khoản" }));
}

/* ---------------- Lập hợp đồng ---------------- */

const TermSchema = z.object({ startDate: dateOpt, endDate: dateOpt, term: z.string().optional() });
/** Ô Thời hạn: số tháng, "0" không xác định thời hạn, "date" tới một ngày */
function readTerm(kind: ContractKind, raw: Record<string, string>): { startDate: string | null; endDate: string | null; termMonths: number | null } | Bad {
  const p = TermSchema.safeParse(raw);
  if (!p.success) return { fieldErrors: fe(p.error) };
  const { startDate, endDate, term } = p.data;
  if (kind !== "LABOR") {
    if (startDate && endDate && endDate < startDate) return { fieldErrors: { endDate: "Trước ngày bắt đầu" } };
    return { startDate: startDate ?? null, endDate: kind === "PROBATION" ? (endDate ?? null) : null, termMonths: null };
  }
  if (term !== "date") {
    const n = Number(term ?? 12);
    if (!Number.isInteger(n) || n < 0 || n > MAX_TERM) return { fieldErrors: { term: `Tối đa ${MAX_TERM} tháng` } };
    return { startDate: startDate ?? null, endDate: null, termMonths: n };
  }
  if (!startDate) return { fieldErrors: { startDate: "Chọn ngày bắt đầu" } };
  if (!endDate) return { fieldErrors: { endDate: "Chọn ngày kết thúc" } };
  if (endDate < startDate) return { fieldErrors: { endDate: "Trước ngày bắt đầu" } };
  if (endDate > termEnd(startDate, MAX_TERM)) return { fieldErrors: { endDate: `Xác định thời hạn tối đa ${MAX_TERM} tháng` } };
  return { startDate, endDate, termMonths: null };
}

/** Lần thứ ba ký xác định thời hạn: luật buộc ký không xác định thời hạn, chỉ cảnh báo vì có ngoại lệ (người cao tuổi, người nước ngoài…) */
async function termNotice(q: Query, employeeId: string, kind: ContractKind, termMonths: number | null): Promise<string | undefined> {
  const n = kind === "LABOR" && termMonths !== 0 ? fixedTerms(await loadContracts(q), employeeId) : 0;
  return n >= MAX_FIXED_TERMS ? `Đã ký ${n} lần xác định thời hạn: lần này phải ký không xác định thời hạn (Điều 20 Bộ luật Lao động)` : undefined;
}

export async function createContract(employeeId: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const raw = fields(form), today = todayISO();
  const r = await (await hrSql()).tx(async (q): Promise<Bad | { id: string; number: string; kind: ContractKind; notice?: string }> => {
    const emp = (await loadEmployees(q)).find((e) => e.id === employeeId), t = (await loadTemplates(q)).find((x) => x.id === raw.templateId);
    if (!emp) return { error: "Không tìm thấy nhân viên" };
    if (!canEditPay(me, emp)) return { error: "Hợp đồng của chính bạn do Quản trị lập" };
    if (!t || !t.active) return { fieldErrors: { templateId: "Chọn mẫu" } };
    const term = readTerm(t.kind, raw);
    if (isBad(term)) return term;
    // Phụ lục: kèm hợp đồng lao động mới nhất, ưu tiên bản đã ký
    const labor = (await loadContracts(q)).filter((c) => c.employeeId === emp.id && c.kind === "LABOR" && c.status !== "CANCELLED").sort((a, b) => Number(b.status === "SIGNED") - Number(a.status === "SIGNED") || (b.startDate ?? "").localeCompare(a.startDate ?? ""));
    const number = await nextNumber(q, t.kind, today.slice(0, 4));
    const id = await hrInsert(q, "hr_contract", { employeeId: emp.id, templateId: t.id, kind: t.kind, number, docDate: today, ...term, parentId: isAnnex(t.kind) ? labor[0]?.id : undefined, createdById: me.id });
    return { id, number, kind: t.kind, notice: await termNotice(q, emp.id, t.kind, term.termMonths) };
  });
  if (isBad(r)) return r;
  await audit(me.id, "hr_contract", r.id, "create", { number: r.number, kind: r.kind, employeeId });
  done();
  return { ok: true, id: r.id, notice: r.notice };
}

const InfoSchema = z.object({ number: z.string().trim().min(1, "Nhập số").max(50), docDate: date, parentId: uuid.optional().or(z.literal("")).transform((v) => v || undefined), note: z.string().trim().max(500).optional() });

/** Số, ngày lập, thời hạn, hợp đồng chính */
export async function saveContractInfo(id: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const raw = fields(form), p = InfoSchema.safeParse(raw);
  if (!p.success) return { fieldErrors: fe(p.error) };
  let notice: string | undefined;
  const r = await onDraft(id, me, async (q, { contract: c }) => {
    const term = readTerm(c.kind, raw);
    if (isBad(term)) return term;
    await q("SELECT pg_advisory_xact_lock(hashtext('hr_contract_number'))");
    const all = await loadContracts(q);
    if (all.some((x) => x.id !== id && x.number === p.data.number)) return { fieldErrors: { number: "Số này đã dùng" } };
    if (p.data.parentId && !all.some((x) => x.id === p.data.parentId && x.employeeId === c.employeeId && x.id !== id)) return { fieldErrors: { parentId: "Chọn hợp đồng của nhân viên này" } };
    await hrUpdate(q, "hr_contract", id, { number: p.data.number, docDate: p.data.docDate, parentId: isAnnex(c.kind) ? (p.data.parentId ?? null) : null, note: p.data.note || null, ...term });
    notice = await termNotice(q, c.employeeId, c.kind, term.termMonths);
  });
  if (r) return r;
  await audit(me.id, "hr_contract", id, "info", { number: p.data.number });
  done();
  return { ok: true, notice };
}

const time = z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Nhập giờ").or(z.literal("")).transform((v) => v || undefined);
const text = (max: number) => z.string().trim().max(max, `Tối đa ${max} chữ`).transform((v) => v || undefined);
const int = (max: number) => numField("INT", { max }).transform((v) => v ?? undefined);
const SETTINGS = {
  legalName: text(200), companyTaxCode: text(30), legalAddress: text(300), legalPhone: text(50), rep: text(100), repTitle: text(100), proxy: text(200), signPlace: text(100), workPlace: text(300),
  workFrom: time, workTo: time, lunchFrom: time, lunchTo: time, leaveNotice: int(30), secrecyMonths: int(120), probationNotice: int(60), expiryNotice: int(180),
} satisfies Record<keyof ContractSettings, z.ZodTypeAny>;

/** Các ô thông số hợp đồng có trên form */
function readSettings(raw: Record<string, string>): { patch: Partial<ContractSettings> } | Bad {
  const patch: Record<string, unknown> = {}, fieldErrors: Record<string, string> = {};
  for (const [k, s] of Object.entries(SETTINGS)) {
    if (!(k in raw)) continue;
    const r = s.safeParse(raw[k]);
    if (r.success) patch[k] = r.data;
    else fieldErrors[k] = r.error.issues[0].message;
  }
  return Object.keys(fieldErrors).length ? { fieldErrors } : { patch };
}
/** Giờ làm phải theo thứ tự: vào làm < nghỉ trưa < hết nghỉ trưa < tan làm */
function hoursError(s: ContractSettings): Record<string, string> | undefined {
  const order = (["workFrom", "lunchFrom", "lunchTo", "workTo"] as const).filter((k) => s[k]);
  const bad = order.find((k, i) => i > 0 && s[k]! <= s[order[i - 1]]!);
  return bad && { [bad]: "Giờ chưa đúng thứ tự" };
}
async function writeSettings(q: Query, patch: Partial<ContractSettings>): Promise<Bad | void> {
  const [row] = await q<{ c: ContractSettings | null }>("SELECT value -> 'contract' AS c FROM app.setting WHERE id = 1 FOR UPDATE");
  const next = { ...row?.c, ...patch }, bad = hoursError(next);
  if (bad) return { fieldErrors: bad };
  await patchSettings(q, () => ({ contract: next }));
}

/** Thông số kinh doanh › Nhân sự › Hợp đồng lao động */
export async function saveContractSettings(_: FormState, form: FormData): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const p = readSettings(fields(form));
  if (isBad(p)) return p;
  const r = await (await sql()).tx((q) => writeSettings(q, p.patch));
  if (r) return r;
  await audit(me.id, "setting", undefined, "contract", { to: Object.keys(p.patch) });
  done();
  return { ok: true };
}

const EMP_FIELDS = { email: z.string().trim().toLowerCase().email("Email không hợp lệ").or(z.literal("")), bankName: z.string().trim().max(200), title: z.string().trim().max(200), managerId: uuid.or(z.literal("")) };

/** Điền chỗ thiếu của hợp đồng: thông tin cá nhân ghi vào hồ sơ, thông tin công ty / quy định ghi vào Thông số kinh doanh. Ô bỏ trống giữ nguyên */
export async function fillContract(id: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const raw = Object.fromEntries(Object.entries(fields(form)).filter(([, v]) => v.trim())), personal = readProfile(raw), company = readSettings(raw);
  const emp = z.object(EMP_FIELDS).partial().safeParse(Object.fromEntries(Object.keys(EMP_FIELDS).filter((k) => raw[k]).map((k) => [k, raw[k]])));
  if ("fieldErrors" in personal || isBad(company) || !emp.success) return { fieldErrors: { ...("fieldErrors" in personal ? personal.fieldErrors : {}), ...(isBad(company) ? company.fieldErrors : {}), ...(emp.success ? {} : fe(emp.error)) } };
  if (!Object.keys(personal.patch).length && !Object.keys(company.patch).length && !Object.keys(emp.data).length) return { error: "Chưa điền ô nào" };
  const blocked = secretBlocked(personal.patch);
  if (blocked) return { fieldErrors: { [blocked]: NO_KEY } };
  let employeeId = "", changed: string[] = [];
  const r = await onDraft(id, me, async (q, { employee: e }) => {
    if (emp.data.managerId && (emp.data.managerId === e.id || !(await loadEmployees(q)).some((x) => x.id === emp.data.managerId))) return { fieldErrors: { managerId: "Chọn người khác" } };
    const patch = profileChanges(await loadProfile(q, e.id), personal.patch);
    employeeId = e.id;
    changed = [...Object.keys(patch), ...Object.keys(emp.data)];
    await hrUpdate(q, "hr_employee", e.id, { ...profileCols(patch), ...emp.data });
    if (Object.keys(company.patch).length) return writeSettings(q, company.patch);
  });
  if (r) return r;
  // Nhật ký chỉ nêu tên ô: CCCD, địa chỉ, số tài khoản không vào nhật ký
  if (changed.length) await audit(me.id, "hr_employee", employeeId, "update", { personal: changed });
  if (Object.keys(company.patch).length) await audit(me.id, "setting", undefined, "contract", { to: Object.keys(company.patch) });
  done();
  return { ok: true };
}

/** Sửa riêng một biến cho hợp đồng này; `value` trống = về giá trị tự điền */
export async function saveContractVar(id: string, key: string, value: string): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const v = String(value ?? "").trim();
  if (!VAR_BY_KEY.has(key) || isOwnVar(key)) return { error: "Không sửa riêng được mục này" };
  if (v.length > 500) return { fieldErrors: { value: "Tối đa 500 chữ" } };
  const secret = SECRET_VARS.has(key);
  if (secret && v && !encryptionAvailable()) return { fieldErrors: { value: NO_KEY } };
  const r = await onDraft(id, me, async (q, { contract: c, locked }) => {
    if (secret && c.varsSecret && locked) return { error: NO_KEY };
    const next = { ...(secret ? secretsOf(c.varsSecret) : c.vars) };
    if (v) next[key] = v;
    else delete next[key];
    await hrUpdate(q, "hr_contract", id, secret ? { varsSecret: Object.keys(next).length ? encryptSecret(JSON.stringify(next)) : null } : { vars: JSON.stringify(next) });
  });
  if (r) return r;
  await audit(me.id, "hr_contract", id, v ? "override" : "override_off", { field: key });
  done();
  return { ok: true };
}

/** Sửa lời văn một điều khoản cho riêng hợp đồng này; giống hệt mẫu thì coi như chưa sửa, trống = bỏ điều khoản. `data` null = về theo mẫu */
export async function saveContractSection(id: string, sectionId: string, was: SectionText, data: SectionInput | null): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const s = data && readSection(data);
  if (s && isBad(s)) return s;
  const r = await onDraft(id, me, async (q, { contract: c, sections, template }) => {
    const now = sections.find((x) => x.id === sectionId), base = template.sections.find((x) => x.id === sectionId);
    if (!now || !sameText(now, was)) return { error: CHANGED };
    const edits = { ...c.edits };
    if (!s || (base && sameText(base, s.text))) delete edits[sectionId];
    else edits[sectionId] = { ...s.text, base: base ? { title: base.title, body: base.body } : c.edits[sectionId].base };
    await hrUpdate(q, "hr_contract", id, { edits: JSON.stringify(edits) });
  });
  if (r) return r;
  await audit(me.id, "hr_contract", id, data ? "edit" : "edit_off", { section: sectionId });
  done();
  return { ok: true };
}

/* ---------------- Ký, huỷ ---------------- */

const link = z.string().trim().max(1000).refine((v) => !v || /^https:\/\/\S+$/i.test(v), "Dán link https://…").transform((v) => v || undefined);
const SignSchema = z.object({ signedOn: date, scanUrl: link.optional(), was: z.string(), missingOk: z.string().optional() });

/** Đã ký: chụp lời văn và mọi giá trị đang hiện. Từ đây mẫu, hồ sơ, quy định đổi cũng không ảnh hưởng */
export async function signContract(id: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const p = SignSchema.safeParse(fields(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const { signedOn, scanUrl, was, missingOk } = p.data;
  if (signedOn > todayISO()) return { fieldErrors: { signedOn: "Chưa tới ngày này" } };
  let number = "";
  const r = await onDraft(id, me, async (q, v) => {
    if (v.print !== was) return { error: "Nội dung vừa đổi so với lúc mở trang. Tải lại, kiểm lại với bản giấy rồi lưu" };
    if (v.locked) return { error: NO_KEY };
    if (!v.term.start) return { error: "Chưa có ngày bắt đầu, điền ở Thông tin hợp đồng" };
    if (v.missing.length && !missingOk) return { fieldErrors: { missingOk: "Xác nhận chỗ còn thiếu" } };
    if (v.contract.kind === "LABOR" && v.contract.termMonths !== 0 && !v.term.end) return { error: "Chưa có thời hạn, điền ở Thông tin hợp đồng" };
    if (!(await freezeContract(q, v, signedOn, scanUrl))) return { error: NO_KEY };
    number = v.contract.number;
    await notifyHr(q, [v.employee.userId], me.id, `Hợp đồng ${number} đã ký ngày ${fmtDate(signedOn)}`, `/hr/contracts/${id}`);
  });
  if (r) return r;
  await audit(me.id, "hr_contract", id, "sign", { number, signedOn });
  done();
  return { ok: true };
}

/** Khoá hợp đồng đã ký */
async function onSigned(id: string, me: User, fn: (q: Query) => Promise<void>): Promise<Bad | void> {
  if (!uuid.safeParse(id).success) return { error: "Không tìm thấy hợp đồng" };
  return (await hrSql()).tx(async (q) => {
    const [c] = await q<{ status: string; user_id: string | null }>("SELECT c.status, e.user_id FROM app.hr_contract c JOIN app.hr_employee e ON e.id = c.employee_id WHERE c.id = $1 FOR UPDATE OF c", [id]);
    if (c?.status !== "SIGNED") return { error: "Hợp đồng chưa ký hoặc đã huỷ" };
    if (!canEditPay(me, { userId: c.user_id ?? undefined })) return { error: "Hợp đồng của chính bạn do Quản trị lập" };
    await fn(q);
  });
}

/** Link bản scan: gắn sau khi ký cũng được */
export async function saveContractScan(id: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const p = link.safeParse(String(form.get("scanUrl") ?? ""));
  if (!p.success) return { fieldErrors: { scanUrl: p.error.issues[0].message } };
  const r = await onSigned(id, me, (q) => hrUpdate(q, "hr_contract", id, { scanUrl: p.data ?? null }));
  if (r) return r;
  await audit(me.id, "hr_contract", id, "scan");
  done();
  return { ok: true };
}

/** Bấm nhầm Đã ký hoặc hai bên bỏ hợp đồng: giữ bản chụp để tra, không còn hiệu lực trong app */
export async function cancelContract(id: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  const note = String(form.get("note") ?? "").trim().slice(0, 500);
  if (!note) return { fieldErrors: { note: "Nhập lý do" } };
  const r = await onSigned(id, me, (q) => hrUpdate(q, "hr_contract", id, { status: "CANCELLED", note }));
  if (r) return r;
  await audit(me.id, "hr_contract", id, "cancel", { note });
  done();
  return { ok: true };
}

export async function deleteContract(id: string): Promise<FormState> {
  const me = await hrUser();
  if (isBad(me)) return me;
  let number = "";
  const r = await onDraft(id, me, async (q, v) => {
    number = v.contract.number;
    await q("DELETE FROM app.hr_contract WHERE id = $1 AND status = 'DRAFT'", [id]);
  });
  if (r) return r;
  await audit(me.id, "hr_contract", id, "delete", { number });
  done();
  return { ok: true };
}
