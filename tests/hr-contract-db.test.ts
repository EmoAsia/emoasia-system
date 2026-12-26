import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Hợp đồng nhân viên trên DB: điền ngược vào hồ sơ, mã hoá, thứ tự ưu tiên, đóng băng khi ký, quyền xem */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, impersonation: async () => undefined, actingUserId: () => undefined, forbidWhileImpersonating: async () => null }));
import { GET as wordFile } from "@/app/api/hr/contracts/[id]/route";
import {
  cancelContract, createContract, deleteContract, deleteTemplateSection, fillContract, moveTemplateSection, saveContractInfo, saveContractScan, saveContractSection, saveContractSettings, saveContractTemplate, saveContractVar, saveTemplateSection, signContract,
} from "@/app/actions/hr-contracts";
import { employeeProfile, saveEmployee, saveSalary } from "@/app/actions/hr";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";
import { shiftDay } from "@/lib/hr/calendar";
import { contractDrift, docBlocks, type ContractSection } from "@/lib/hr/contract";
import { contractFor, loadContracts, loadTemplates, viewContract } from "@/lib/hr/contract-data";
import { runContractDaily } from "@/lib/hr/daily";
import { bankAccounts, encryptOldAccounts, loadProfile } from "@/lib/hr/private";
import { hrData, loadEmployees, loadSalaries } from "@/lib/hr/repo";
import { ACTION_NAMES } from "@/lib/mcp/action-specs";

vi.setConfig({ testTimeout: 30_000 });

const CCCD = "001099012345", BANK = "0987654321";
const q = async <T = Record<string, unknown>>(text: string, p?: unknown[]) => (await sql()).query<T>(text, p);
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
let admin: User, manager: User, staff: User, other: User, accountant: User, empId: string, year: string, T: Record<string, string>;
const as = (u: User) => { S.user = u; };
const view = async (id: string) => (await viewContract((await sql()).query, id))!;
const text = async (id: string) => { const v = await view(id); return JSON.stringify(v.sections.flatMap((s) => docBlocks(s, v.values))); };
const create = async (kind: string, o: Record<string, string> = {}) => { const r = await createContract(empId, {}, form({ templateId: T[kind], ...o })); expect(r).toMatchObject({ ok: true }); return r.id!; };
const sign = async (id: string, o: Record<string, string> = {}) => signContract(id, {}, form({ signedOn: todayISO(), was: (await view(id)).print, missingOk: "on", ...o }));
const logs = async () => JSON.stringify(await q("SELECT entity, action, detail FROM app.audit_log"));

beforeAll(async () => {
  const d = await db(), of = (role: string) => d.users.filter((u) => u.role === role && u.active);
  [admin, manager, accountant] = [of("ADMIN")[0], of("MANAGER")[0], of("ACCOUNTANT")[0]];
  [staff, other] = of("SALES");
  await hrData();
  empId = (await q<{ id: string }>("SELECT id FROM app.hr_employee WHERE user_id = $1", [staff.id]))[0].id;
  year = todayISO().slice(0, 4);
}, 120_000);

beforeEach(async () => {
  as(manager);
  for (const t of ["hr_contract", "notification", "audit_log"]) await q(`DELETE FROM app.${t}`);
  await q("UPDATE app.setting SET value = value - 'contract' WHERE id = 1");
  await q("UPDATE app.hr_employee SET start_date = '2025-01-10', probation_end = '2025-03-10', end_date = NULL, title = 'Nhân viên Sales', birth_date = NULL, gender = NULL, address = NULL, id_number_enc = NULL, bank_account_enc = NULL, bank_account = NULL WHERE id = $1", [empId]);
  await q("DELETE FROM app.hr_salary WHERE employee_id = $1", [empId]);
  await q("INSERT INTO app.hr_salary (employee_id, from_month, base_salary, insurance_base) VALUES ($1, '2025-01', 10000000, 5700000)", [empId]);
  T = Object.fromEntries((await loadTemplates((await sql()).query)).filter((t) => t.active).reverse().map((t) => [t.kind, t.id]));
});

describe("lập hợp đồng", () => {
  it("số tự cấp theo loại trong năm, hai người lập cùng lúc không trùng; đổi được số, không trùng số đã có", async () => {
    const [a, b] = await Promise.all([create("LABOR"), create("LABOR")]), c = await create("PROBATION");
    const no = async (id: string) => (await view(id)).contract.number;
    expect([await no(a), await no(b)].sort()).toEqual([`01/${year}/HĐLĐ`, `02/${year}/HĐLĐ`]);
    expect(await no(c)).toBe(`01/${year}/HĐTV`);
    const info = { docDate: todayISO(), term: "12" };
    expect(await saveContractInfo(a, {}, form({ ...info, number: await no(b) }))).toEqual({ fieldErrors: { number: "Số này đã dùng" } });
    expect(await saveContractInfo(a, {}, form({ ...info, number: `15/${year}/HĐLĐ` }))).toMatchObject({ ok: true });
    expect(await no(await create("LABOR"))).toBe(`16/${year}/HĐLĐ`);
  });
  it("thời hạn: trống ngày thì nối sau thử việc và đổi theo hồ sơ; quá 36 tháng bị chặn; lần ba xác định thời hạn thì cảnh báo", async () => {
    const id = await create("LABOR", { term: "12" });
    expect((await view(id)).term).toEqual({ start: "2025-03-11", end: "2026-03-10" });
    await q("UPDATE app.hr_employee SET probation_end = '2025-03-31' WHERE id = $1", [empId]);
    expect((await view(id)).term.start).toBe("2025-04-01");
    expect(await createContract(empId, {}, form({ templateId: T.LABOR, term: "date", startDate: "2026-01-01", endDate: "2029-01-01" }))).toEqual({ fieldErrors: { endDate: "Xác định thời hạn tối đa 36 tháng" } });
    expect(await sign(id)).toMatchObject({ ok: true });
    const second = await create("LABOR", { term: "12" });
    expect((await view(second)).term.start).toBe("2026-04-01"); // nối sau hợp đồng đã ký
    expect(await sign(second)).toMatchObject({ ok: true });
    expect((await createContract(empId, {}, form({ templateId: T.LABOR, term: "12" }))).notice).toContain("không xác định thời hạn");
    expect((await createContract(empId, {}, form({ templateId: T.LABOR, term: "0" }))).notice).toBeUndefined();
  });
  it("phụ lục tự gắn hợp đồng lao động đã ký", async () => {
    const main = await create("LABOR", { term: "0" });
    await sign(main);
    const v = await view(await create("COMMISSION"));
    expect(v.contract.parentId).toBe(main);
    expect(v.values.parent_no).toBe(`01/${year}/HĐLĐ`);
    // Tài khoản lưu tỷ lệ dạng phần (0,08), hợp đồng ghi phần trăm
    await q("UPDATE app.app_user SET rate_solo = 0.075, rate_pair_main = 0.05, rate_pair_sub = 0.03 WHERE id = $1", [staff.id]);
    expect(await text(v.contract.id)).toContain('"text":"7,5"');
    expect((await view(v.contract.id)).values).toMatchObject({ rate_solo: "7,5", rate_main: "5", rate_support: "3" });
    expect(v.missing).not.toContain("parent_no");
  });
});

describe("điền chỗ thiếu, sửa riêng", () => {
  it("điền từ hợp đồng ghi vào hồ sơ và thông số; CCCD, tài khoản nằm mã hoá, không vào nhật ký, không theo danh sách nhân viên", async () => {
    const id = await create("LABOR");
    expect((await view(id)).missing).toEqual(expect.arrayContaining(["id_number", "bank_account", "birth_date", "company_rep"]));
    expect(await fillContract(id, {}, form({ idNumber: "123", workFrom: "9h" }))).toEqual({ fieldErrors: { idNumber: "CCCD 12 số (người nước ngoài: số hộ chiếu)", workFrom: "Nhập giờ" } });
    expect(await fillContract(id, {}, form({ idNumber: "0010 9901 2345", bankAccount: BANK, birthDate: "1995-05-01", gender: "F", rep: "Người Đại Diện", workFrom: "08:30", taxCode: "8000000001", companyTaxCode: "0100000009" }))).toEqual({ ok: true });
    const v = await view(id);
    expect(v.values).toMatchObject({ id_number: CCCD, bank_account: BANK, birth_date: "01/05/1995", gender: "Nữ", company_rep: "Người Đại Diện", work_from: "08:30", tax_code: "8000000001", company_tax_code: "0100000009" });
    // DB: chỉ có bản mã hoá
    const row = JSON.stringify(await q("SELECT * FROM app.hr_employee WHERE id = $1", [empId]));
    expect(row).not.toContain(CCCD);
    expect(row).not.toContain(BANK);
    expect(await logs()).not.toMatch(new RegExp(`${CCCD}|${BANK}|1995-05-01`));
    const list = JSON.stringify(await loadEmployees((await sql()).query));
    expect(list).not.toMatch(new RegExp(`${CCCD}|${BANK}|1995-05-01`));
    expect((await bankAccounts([empId])).get(empId)).toBe(BANK);
    // Sửa hồ sơ ở form khác, không có ô cá nhân: giữ nguyên
    expect(await fillContract(id, {}, form({ workTo: "08:00" }))).toEqual({ fieldErrors: { workTo: "Giờ chưa đúng thứ tự" } });
  });
  it("form hồ sơ: ô cá nhân không gửi thì giữ, gửi trống thì xoá; nhật ký chỉ nêu tên ô", async () => {
    const base = { fullName: staff.name, department: "SALES", title: "Nhân viên Sales", probationRate: "85", taxMethod: "PROGRESSIVE", dependents: "0", userId: staff.id, startDate: "2025-01-10", probationEnd: "2025-03-10" };
    const save = (o: Record<string, string>) => saveEmployee(empId, {}, form({ ...base, ...o })), now = async () => loadProfile((await sql()).query, empId);
    expect(await save({ idNumber: CCCD, bankAccount: BANK, address: "1 đường Mẫu" })).toMatchObject({ ok: true });
    expect(await now()).toMatchObject({ idNumber: CCCD, bankAccount: BANK, address: "1 đường Mẫu" });
    expect(await save({})).toMatchObject({ ok: true });
    expect(await now()).toMatchObject({ idNumber: CCCD, bankAccount: BANK });
    expect(await save({ idNumber: "" })).toMatchObject({ ok: true });
    expect((await now()).idNumber).toBeUndefined();
    expect(await logs()).not.toMatch(new RegExp(`${CCCD}|${BANK}|1 đường Mẫu`));
    expect(await save({ managerId: empId })).toEqual({ fieldErrors: { managerId: "Chọn người khác" } });
  });
  it("sửa riêng thắng hồ sơ; hồ sơ, mẫu đổi thì nháp đổi theo trừ chỗ đã sửa", async () => {
    const id = await create("LABOR");
    expect(await saveContractVar(id, "title", "Trưởng nhóm")).toEqual({ ok: true });
    expect(await saveContractVar(id, "id_number", CCCD)).toEqual({ ok: true });
    expect(JSON.stringify(await q("SELECT * FROM app.hr_contract WHERE id = $1", [id]))).not.toContain(CCCD);
    expect(await saveContractVar(id, "contract_no", "X")).toEqual({ error: "Không sửa riêng được mục này" });
    await q("UPDATE app.hr_employee SET title = 'Chức danh mới', address = 'Nhà mới' WHERE id = $1", [empId]);
    let v = await view(id);
    expect(v.values).toMatchObject({ title: "Trưởng nhóm", address: "Nhà mới", id_number: CCCD });
    expect(v.overridden.sort()).toEqual(["id_number", "title"]);
    await saveContractVar(id, "title", "");
    expect((await view(id)).values.title).toBe("Chức danh mới");

    const s = v.sections.find((x) => x.id === "dieu-2")!, was = { title: s.title, body: s.body };
    expect(await saveContractSection(id, "dieu-2", was, { title: s.title!, body: "Lời riêng {{sai_ten}}" })).toEqual({ fieldErrors: { body: "Không có biến {{sai_ten}}" } });
    expect(await saveContractSection(id, "dieu-2", was, { title: s.title!, body: "Lời riêng." })).toEqual({ ok: true });
    expect(await saveContractSection(id, "dieu-2", was, { title: s.title!, body: "Người thứ hai." })).toEqual({ error: "Người khác vừa sửa điều này, đóng rồi mở lại" });
    const t = (await loadTemplates((await sql()).query)).find((x) => x.id === T.LABOR)!, before = t.sections;
    try {
      const d7 = before.find((x) => x.id === "dieu-7")!;
      expect(await saveTemplateSection(t.id, "dieu-7", null, { title: d7.title, body: d7.body }, { title: "Điều 7. Mới", body: "Mẫu mới." })).toEqual({ ok: true });
      expect(await saveTemplateSection(t.id, "dieu-2", null, was, { title: s.title!, body: "Mẫu điều 2 mới." })).toEqual({ ok: true });
      v = await view(id);
      expect(v.sections.find((x) => x.id === "dieu-7")!.body).toBe("Mẫu mới.");
      expect(v.sections.find((x) => x.id === "dieu-2")).toMatchObject({ body: "Lời riêng.", stale: true, original: { body: "Mẫu điều 2 mới." } });
      expect(await saveContractSection(id, "dieu-2", { title: s.title, body: "Lời riêng." }, null)).toEqual({ ok: true });
      expect((await view(id)).sections.find((x) => x.id === "dieu-2")!.original).toBeUndefined();
    } finally {
      await q("UPDATE app.hr_contract_template SET sections = $2 WHERE id = $1", [t.id, JSON.stringify(before)]);
    }
  });
});

describe("ký hợp đồng", () => {
  it("đóng băng: hồ sơ, lương, mẫu, quy định đổi thì bản đã ký giữ nguyên; không sửa, không xoá được", async () => {
    const id = await create("LABOR", { term: "12" });
    await fillContract(id, {}, form({ idNumber: CCCD, bankAccount: BANK, rep: "Người Đại Diện" }));
    const drafted = await view(id);
    expect(await signContract(id, {}, form({ signedOn: todayISO(), was: drafted.print }))).toEqual({ fieldErrors: { missingOk: "Xác nhận chỗ còn thiếu" } });
    expect(await sign(id, { signedOn: shiftDay(todayISO(), 1) })).toEqual({ fieldErrors: { signedOn: "Chưa tới ngày này" } });
    expect(await sign(id, { scanUrl: "javascript:alert(1)" })).toEqual({ fieldErrors: { scanUrl: "Dán link https://…" } });
    // Hồ sơ đổi trong lúc hộp thoại đang mở: phải xem lại
    await q("UPDATE app.hr_employee SET title = 'Đổi giữa chừng' WHERE id = $1", [empId]);
    expect((await signContract(id, {}, form({ signedOn: todayISO(), was: drafted.print, missingOk: "on" }))).error).toContain("vừa đổi");
    expect(await sign(id)).toEqual({ ok: true });
    const before = await text(id), row = JSON.stringify(await q("SELECT * FROM app.hr_contract WHERE id = $1", [id]));
    expect(before).toContain(CCCD);
    expect(row).not.toContain(CCCD);
    expect(row).not.toContain(BANK);

    await q("UPDATE app.hr_employee SET full_name = 'Tên Khác', title = 'Khác', id_number_enc = NULL WHERE id = $1", [empId]);
    await q("UPDATE app.hr_salary SET base_salary = 99000000 WHERE employee_id = $1", [empId]);
    await saveContractSettings({}, form({ rep: "Đại diện mới" }));
    await q("UPDATE app.setting SET value = value || '{\"hr\": {\"rules\": [{\"from\": \"2025-01\", \"payDay\": 20}]}}' WHERE id = 1");
    const t = (await loadTemplates((await sql()).query)).find((x) => x.id === T.LABOR)!;
    await q("UPDATE app.hr_contract_template SET sections = '[{\"id\": \"a\", \"body\": \"Mẫu khác hẳn\"}]' WHERE id = $1", [t.id]);
    try {
      expect(await text(id)).toBe(before);
      const locked = { error: "Hợp đồng đã ký, không sửa được. Cần đổi thì lập phụ lục" };
      expect(await saveContractVar(id, "title", "X")).toEqual(locked);
      expect(await fillContract(id, {}, form({ address: "X" }))).toEqual(locked);
      expect(await saveContractSection(id, "dieu-1", { body: "" }, { title: "", body: "X" })).toEqual(locked);
      expect(await saveContractInfo(id, {}, form({ number: "X", docDate: todayISO(), term: "0" }))).toEqual(locked);
      expect(await deleteContract(id)).toEqual(locked);
      expect(await sign(id)).toEqual(locked);
      expect(await text(id)).toBe(before);
      expect(await saveContractScan(id, {}, form({ scanUrl: "https://drive.example.com/x" }))).toEqual({ ok: true });
    } finally {
      await q("UPDATE app.hr_contract_template SET sections = $2 WHERE id = $1", [t.id, JSON.stringify(t.sections)]);
      await q("UPDATE app.hr_employee SET full_name = $2 WHERE id = $1", [empId, staff.name]);
      await q("UPDATE app.setting SET value = value - 'hr' WHERE id = 1");
    }
    expect(await cancelContract(id, {}, form({ note: "" }))).toEqual({ fieldErrors: { note: "Nhập lý do" } });
    expect(await cancelContract(id, {}, form({ note: "Bấm nhầm" }))).toEqual({ ok: true });
    expect(await saveContractScan(id, {}, form({ scanUrl: "" }))).toEqual({ error: "Hợp đồng chưa ký hoặc đã huỷ" });
  });
  it("đổi lương, chức danh sau khi ký: nhắc lập phụ lục; ký phụ lục thay đổi thì hết nhắc", async () => {
    await sign(await create("LABOR", { term: "0" }));
    const r = await saveSalary(empId, {}, form({ fromMonth: `${Number(year) + 1}-01`, baseSalary: "12.000.000", insuranceBase: "5.700.000", allowance: "0", allowanceNontax: "0" }));
    expect(r.notice).toContain("Khác hợp đồng đã ký: lương cơ bản. Cần lập phụ lục");
    expect(r.noticeHref).toBe(`/hr/employees?hd=${empId}`);
    const annex = await create("OTHER");
    expect((await view(annex)).values).toMatchObject({ start_date: `01/01/${Number(year) + 1}`, base_salary: "12.000.000" });
    expect(await sign(annex)).toEqual({ ok: true });
    const s = (await sql()).query, emp = (await loadEmployees(s)).find((e) => e.id === empId)!;
    expect(contractDrift(await loadContracts(s), emp, await loadSalaries(s))).toEqual([]);
  });
});

describe("bản thử không có khoá mã hoá", () => {
  it("vẫn mở, soạn, ký được; CCCD đã lưu thì không đọc, không ghi đè, không ký thiếu mà không biết", async () => {
    const id = await create("LABOR"), clean = await create("LABOR");
    await fillContract(id, {}, form({ idNumber: CCCD }));
    const enc = async () => (await q<{ v: string }>("SELECT id_number_enc AS v FROM app.hr_employee WHERE id = $1", [empId]))[0].v, was = await enc();
    vi.stubEnv("DATABASE_URL", "postgres://preview");
    vi.stubEnv("APP_ENCRYPTION_KEY", "");
    try {
      expect(await view(id)).toMatchObject({ locked: true, missing: expect.arrayContaining(["id_number"]) });
      expect(await fillContract(id, {}, form({ idNumber: "001099999999" }))).toEqual({ fieldErrors: { idNumber: "Bản thử không có khoá mã hoá, nhập trên bản chính" } });
      expect(await saveContractVar(id, "bank_account", "123456")).toEqual({ fieldErrors: { value: "Bản thử không có khoá mã hoá, nhập trên bản chính" } });
      expect(await fillContract(id, {}, form({ address: "Hà Nội" }))).toEqual({ ok: true });
      expect(await enc()).toBe(was);
      expect(await sign(id)).toEqual({ error: "Bản thử không có khoá mã hoá, nhập trên bản chính" });
      await q("UPDATE app.hr_employee SET id_number_enc = NULL WHERE id = $1", [empId]);
      expect(await sign(clean)).toEqual({ ok: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("quyền", () => {
  it("nhân viên chỉ xem hợp đồng đã ký của mình, số giấy tờ che; người khác, Kế toán không xem được; không ai ngoài Quản lý thao tác", async () => {
    const id = await create("LABOR");
    await fillContract(id, {}, form({ idNumber: CCCD, bankAccount: BANK }));
    expect(await contractFor(staff, id)).toBeUndefined(); // còn nháp
    await sign(id);
    const mine = (await contractFor(staff, id))!;
    expect(mine.manage).toBe(false);
    expect(mine.values).toMatchObject({ id_number: "••••••••2345", bank_account: "••••••4321" });
    expect(JSON.stringify(mine)).not.toMatch(new RegExp(`${CCCD}|${BANK}`));
    for (const u of [other, accountant]) expect(await contractFor(u, id)).toBeUndefined();
    expect((await contractFor(manager, id))!.values.id_number).toBe(CCCD);
    expect(await contractFor(manager, "khong-phai-id")).toBeUndefined();

    const file = async () => (await wordFile(new Request("http://x"), { params: Promise.resolve({ id }) })).status;
    expect(await file()).toBe(200);
    for (const u of [staff, accountant, other]) {
      as(u);
      const no = { error: "Chỉ Quản trị / Quản lý" };
      expect(await file()).toBe(403);
      expect(await employeeProfile(empId)).toEqual(no);
      expect(await createContract(empId, {}, form({ templateId: T.LABOR }))).toEqual(no);
      expect(await cancelContract(id, {}, form({ note: "x" }))).toEqual(no);
      expect(await saveContractSettings({}, form({ rep: "x" }))).toEqual(no);
      expect(await deleteTemplateSection(T.LABOR, "dieu-1")).toEqual(no);
      expect(await saveContractTemplate(null, {}, form({ name: "Mẫu lạ", kind: "LABOR" }))).toEqual(no);
    }
  });
  it("Quản lý không lập hợp đồng cho chính mình, Quản trị lập được", async () => {
    const [m] = await q<{ id: string }>("SELECT id FROM app.hr_employee WHERE user_id = $1", [manager.id]);
    const f = () => form({ templateId: T.LABOR });
    expect(await createContract(m.id, {}, f())).toEqual({ error: "Hợp đồng của chính bạn do Quản trị lập" });
    as(admin);
    const r = await createContract(m.id, {}, f());
    expect(r.ok).toBe(true);
    as(manager);
    expect(await saveContractVar(r.id!, "base_salary", "99")).toEqual({ error: "Hợp đồng của chính bạn do Quản trị lập" });
    expect(await fillContract(r.id!, {}, form({ address: "x" }))).toEqual({ error: "Hợp đồng của chính bạn do Quản trị lập" });
  });
  it("AI qua MCP không có thao tác hợp đồng, hồ sơ nhân viên", () => {
    expect(ACTION_NAMES.join(" ")).not.toMatch(/employee|salary|payroll|hr_|(create|sign|fill|cancel)_contract/i);
  });
});

describe("mẫu", () => {
  it("thêm mẫu chép từ mẫu có sẵn, thêm / chuyển / xoá điều khoản, biến lạ bị chặn", async () => {
    const r = await saveContractTemplate(null, {}, form({ name: "Mẫu thử", kind: "LABOR", copyFrom: T.LABOR, departments: "SALES", active: "on", sort: "50" }));
    const get = async () => (await loadTemplates((await sql()).query)).find((t) => t.id === r.id)!, ids = (s: ContractSection[]) => s.map((x) => x.id);
    try {
      expect(await get()).toMatchObject({ name: "Mẫu thử", departments: ["SALES"], active: true });
      const n = (await get()).sections.length;
      expect(await saveTemplateSection(r.id!, null, "dieu-1", null, { title: "Điều thêm", body: "Chữ {{full_name}}." })).toEqual({ ok: true });
      expect((await get()).sections).toHaveLength(n + 1);
      const at = ids((await get()).sections).indexOf("dieu-1");
      expect((await get()).sections[at + 1].title).toBe("Điều thêm");
      await moveTemplateSection(r.id!, "dieu-1", 1);
      expect(ids((await get()).sections)[at + 1]).toBe("dieu-1");
      await deleteTemplateSection(r.id!, "dieu-1");
      expect(ids((await get()).sections)).not.toContain("dieu-1");
      expect(await saveTemplateSection(r.id!, null, null, null, { title: "", body: "{{luong}}" })).toEqual({ fieldErrors: { body: "Không có biến {{luong}}" } });
    } finally {
      await q("DELETE FROM app.hr_contract_template WHERE id = $1", [r.id]);
    }
  });
});

describe("nhắc hằng ngày", () => {
  it("sắp hết thử việc, sắp hết hạn: báo Quản lý một lần; số tài khoản cũ được mã hoá nốt", async () => {
    const texts = async () => (await q<{ text: string }>("SELECT text FROM app.notification WHERE user_id = $1 AND link = $2 ORDER BY created_at", [manager.id, `/hr/employees?hd=${empId}`])).map((n) => n.text);
    await q("UPDATE app.hr_employee SET bank_account = $2, probation_end = '2027-03-10' WHERE id = $1", [empId, BANK]);
    await runContractDaily("2027-03-02");
    expect(await texts()).toEqual([]);
    for (const d of ["2027-03-03", "2027-03-04", "2027-03-11"]) await runContractDaily(d);
    expect(await texts()).toEqual([`${staff.name} hết thử việc 10/03/2027: báo kết quả và ký hợp đồng lao động`]);
    expect((await q("SELECT 1 FROM app.hr_employee WHERE bank_account IS NOT NULL")).length).toBe(0);
    expect((await loadProfile((await sql()).query, empId)).bankAccount).toBe(BANK);
    expect(await encryptOldAccounts((await sql()).query)).toBe(0);

    await q("DELETE FROM app.notification");
    for (const [start, end] of [["2025-03-11", "2026-03-10"], ["2026-03-11", "2027-03-10"]]) await sign(await create("LABOR", { term: "date", startDate: start, endDate: end }));
    await q("DELETE FROM app.notification");
    await runContractDaily("2027-02-07");
    expect(await texts()).toEqual([]);
    await runContractDaily("2027-02-08");
    await runContractDaily("2027-02-09");
    expect(await texts()).toEqual([`Hợp đồng 02/${year}/HĐLĐ của ${staff.name} hết hạn 10/03/2027. Đã ký 2 lần xác định thời hạn, ký tiếp phải là không xác định thời hạn`]);
  });
});
