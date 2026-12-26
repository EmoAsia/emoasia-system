import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildDocx } from "@/lib/docx";
import { DEFAULT_RULE } from "@/lib/hr/calendar";
import {
  VAR_BY_KEY, autoValues, contractAlert, contractDrift, defaultTemplate, docBlocks, fixedTerms, maskSecret, maskValues, mergeSections, missingVars, nextKind, termEnd, termOf, varsIn, wholeMonths, withOverrides, wordDiff,
  type ContractRow, type ContractSection, type ContractTemplate, type ValueInput,
} from "@/lib/hr/contract";
import type { Employee, SalaryLevel } from "@/lib/hr/domain";

/** Mẫu nạp sẵn trong migration, theo thứ tự: thử việc, lao động, hoa hồng, thay đổi hợp đồng */
const [PROBATION, LABOR, COMMISSION, CHANGE] = [...readFileSync("db/0197_contracts.sql", "utf8").matchAll(/\$doc\$([\s\S]*?)\$doc\$/g)].map((m) => JSON.parse(m[1]) as ContractSection[]);
const EMP: Employee = { id: "e1", fullName: "Người Mẫu", email: "mau@example.com", department: "SALES", title: "Nhân viên Sales", startDate: "2027-01-10", probationEnd: "2027-03-10", probationRate: 85, taxMethod: "PROGRESSIVE", dependents: 0, kpiEligible: true, bankName: "Ngân hàng mẫu" };
const LV: SalaryLevel = { id: "l1", employeeId: "e1", fromMonth: "2027-01", baseSalary: 10_000_000, insuranceBase: 5_700_000, allowance: 1_000_000, allowanceNontax: 0, allowanceNote: "tiền ăn, điện thoại" };
const input = (o: Partial<ValueInput> = {}): ValueInput => ({
  contract: { kind: "PROBATION", number: "01/2027/HĐTV", docDate: "2027-01-08" }, term: { start: "2027-01-10", end: "2027-03-10" }, employee: EMP, level: LV, managerName: "Người Quản Lý", rates: { solo: 15, main: 10, support: 5 },
  profile: { birthDate: "1995-05-01", gender: "F", phone: "0900000000", address: "Hà Nội", taxCode: "8000000001", socialInsuranceNo: "0100000001", idIssuedOn: "2022-01-02", idNumber: "001000000001", bankAccount: "0001234567" },
  settings: { legalName: "CÔNG TY MẪU", companyTaxCode: "0100000000", legalAddress: "1 đường Mẫu", legalPhone: "024", rep: "Đại Diện", repTitle: "Giám đốc", signPlace: "Hà Nội", workFrom: "08:30", workTo: "17:30", lunchFrom: "12:00", lunchTo: "13:00", leaveNotice: 3, secrecyMonths: 24 },
  company: {}, rule: DEFAULT_RULE, parent: { number: "02/2027/HĐLĐ", docDate: "2027-03-11" }, ...o,
});
const textOf = (sections: ContractSection[], values: Record<string, string | undefined>) => sections.flatMap((s) => docBlocks(s, values)).map((b) => ("text" in b ? [b.text] : "items" in b ? b.items : b.rows.flat()).map((x) => x.map((t) => t.text).join("")).join("\n")).join("\n");

describe("thời hạn hợp đồng", () => {
  it("n tháng kết thúc ở ngày liền trước ngày tương ứng; tháng cuối không có ngày đó thì hết tháng", () => {
    expect(termEnd("2027-01-01", 12)).toBe("2027-12-31");
    expect(termEnd("2027-03-11", 12)).toBe("2028-03-10");
    expect(termEnd("2027-03-31", 6)).toBe("2027-09-30");
    expect(termEnd("2028-02-29", 12)).toBe("2029-02-28");
    expect(wholeMonths("2027-03-11", "2028-03-10")).toBe(12);
    expect(wholeMonths("2027-03-11", "2028-03-15")).toBeUndefined();
  });
  it("trống ngày thì theo hồ sơ: thử việc theo ngày vào làm; lao động nối sau hợp đồng trước, sau thử việc, hoặc ngày vào làm", () => {
    const c = { docDate: "2027-03-01" }, employee = { startDate: "2027-01-10", probationEnd: "2027-03-10" };
    expect(termOf({ contract: { ...c, kind: "PROBATION" }, employee })).toEqual({ start: "2027-01-10", end: "2027-03-10" });
    expect(termOf({ contract: { ...c, kind: "LABOR", termMonths: 12 }, employee })).toEqual({ start: "2027-03-11", end: "2028-03-10" });
    expect(termOf({ contract: { ...c, kind: "LABOR", termMonths: 0 }, employee, previousEnd: "2028-03-10" })).toEqual({ start: "2028-03-11", end: undefined });
    expect(termOf({ contract: { ...c, kind: "LABOR", startDate: "2027-05-01", endDate: "2027-08-15" }, employee })).toEqual({ start: "2027-05-01", end: "2027-08-15" });
    expect(termOf({ contract: { ...c, kind: "COMMISSION" }, employee, parentStart: "2027-03-11" }).start).toBe("2027-03-11");
    expect(termOf({ contract: { ...c, kind: "OTHER" }, employee, parentStart: "2027-03-11", salaryFrom: "2027-07" }).start).toBe("2027-07-01");
  });
});

describe("tự điền biến", () => {
  it("mẫu nạp sẵn chỉ dùng biến có trong danh sách, đủ dữ liệu thì không còn chỗ thiếu", () => {
    for (const s of [PROBATION, LABOR, COMMISSION, CHANGE]) {
      expect(varsIn(s).filter((k) => !VAR_BY_KEY.has(k))).toEqual([]);
      expect(missingVars(s, autoValues(input()))).toEqual([]);
      expect(textOf(s, {})).not.toMatch(/\{\{|\d+%/);
    }
  });
  it("hợp đồng thử việc 60 ngày, lương 85%: số khớp tính tay", () => {
    const t = textOf(PROBATION, autoValues(input()));
    expect(t).toContain("Thử việc 60 ngày, từ ngày 10/01/2027 đến hết ngày 10/03/2027.");
    expect(t).toContain("Lương thử việc bằng 85% lương chính thức: 8.500.000 đồng/tháng.");
    expect(t).toContain("Hà Nội, ngày 08 tháng 01 năm 2027");
    expect(t).toContain("Ngày sinh: 01/05/1995. Giới tính: Nữ");
    expect(t).toContain("Trong thời gian thử việc chưa giải quyết phép năm.");
  });
  it("quy định đổi thì lời hợp đồng đổi theo", () => {
    const i = input({ contract: { kind: "LABOR", number: "1", docDate: "2027-03-08", termMonths: 12 }, term: { start: "2027-03-11", end: "2028-03-10" } });
    expect(textOf(LABOR, autoValues(i))).toContain("Hợp đồng xác định thời hạn 12 tháng, từ ngày 11/03/2027 đến hết ngày 10/03/2028.");
    expect(textOf(LABOR, autoValues(i))).toMatch(/nghỉ 2 thứ Bảy.*cả ngày và tính 1 ngày công/);
    const t = textOf(LABOR, autoValues({ ...i, contract: { ...i.contract, termMonths: 0 }, term: { start: "2027-03-11" }, rule: { ...DEFAULT_RULE, satOff: 1, satWork: 0.5, payDay: 5, leavePerMonth: 1.5, leaveExpiryMonth: 6 } }));
    expect(t).toContain("Hợp đồng không xác định thời hạn, từ ngày 11/03/2027.");
    expect(t).toMatch(/nghỉ 1 thứ Bảy.*buổi sáng và tính 0,5 ngày công/);
    expect(t).toContain("Trả lương vào ngày 5 của tháng sau");
    expect(t).toContain("Phép năm 18 ngày cho đủ 12 tháng làm việc. Mỗi tháng làm việc được cộng 1,5 ngày");
    expect(t).toContain("đến hết ngày 30/6");
    expect(t).toContain("(8 giờ/ngày)");
    expect(t).toContain("Phụ cấp cố định: 1.000.000 đồng/tháng, gồm tiền ăn, điện thoại.");
  });
  it("thứ tự ưu tiên: sửa riêng, hồ sơ, quy định", () => {
    expect(autoValues(input({ employee: { ...EMP, startDate: undefined } })).probation_days).toBe("60");
    const auto = autoValues(input({ employee: { ...EMP, probationEnd: "2027-02-08", probationRate: 90 } }));
    expect([auto.probation_days, auto.probation_pct, auto.probation_salary]).toEqual(["30", "90", "9.000.000"]);
    const v = withOverrides(auto, { probation_pct: "100", title: " ", contract_no: "99", la: "x" });
    expect([v.probation_pct, v.title, v.contract_no, v.la]).toEqual(["100", "Nhân viên Sales", "01/2027/HĐTV", undefined]);
  });
  it("thiếu dữ liệu thì báo thiếu, không in số 0 hay chữ undefined", () => {
    const v = autoValues(input({ profile: {}, level: undefined, settings: {}, rates: undefined, managerName: undefined, company: { name: "TÊN TRÊN INVOICE" } }));
    expect(v.company_name).toBe("TÊN TRÊN INVOICE");
    expect(missingVars(LABOR, v)).toEqual(expect.arrayContaining(["id_number", "birth_date", "base_salary", "insurance_base", "allowance", "manager", "company_rep", "work_from", "work_hours", "leave_notice"]));
    expect(textOf(LABOR, v)).toContain("Mức lương theo chức danh: …… đồng/tháng.");
    expect(textOf(LABOR, v)).not.toMatch(/undefined|NaN/);
  });
});

describe("lời văn", () => {
  const T: ContractSection[] = [{ id: "a", title: "Điều 1", body: "Chữ mẫu {{title}}." }, { id: "b", title: "Điều 2", body: "Khác." }, { id: "ky", body: "| A | B |\n| | |\n| {{company_rep}} | {{full_name}} |" }];
  it("sửa riêng giữ nguyên khi mẫu đổi, báo mẫu đã đổi; điều khác theo mẫu mới", () => {
    const edits = { a: { title: "Điều 1", body: "Chữ riêng.", base: { title: "Điều 1", body: "Chữ mẫu {{title}}." } } };
    expect(mergeSections(T, edits)[0]).toMatchObject({ body: "Chữ riêng.", stale: false, original: { body: "Chữ mẫu {{title}}." } });
    const next = [{ ...T[0], body: "Mẫu mới." }, { ...T[1], body: "Khác mới." }, T[2]];
    expect(mergeSections(next, edits)).toMatchObject([{ body: "Chữ riêng.", stale: true }, { body: "Khác mới." }, {}]);
    // Mẫu bỏ hẳn điều đã sửa riêng: vẫn giữ, đứng trước phần ký tên
    expect(mergeSections(T.slice(1), edits).map((s) => [s.id, !!s.dropped])).toEqual([["b", false], ["a", true], ["ky", false]]);
  });
  it("danh sách tự đánh số, bảng ký tên có hàng trống, giá trị có dấu * và | không phá định dạng", () => {
    const b = docBlocks({ id: "x", body: "Mở đầu\n3. Một {{title}}\n7. Hai **đậm**\n- gạch" }, { title: "**A** | B" });
    expect(b.map((x) => x.kind)).toEqual(["p", "ol", "ul"]);
    expect(b[1]).toMatchObject({ items: [[{ text: "Một " }, { text: "**A** | B", key: "title" }], [{ text: "Hai " }, { text: "đậm", b: true }]] });
    expect(docBlocks(T[2], {})[0]).toMatchObject({ kind: "table", sign: true });
    expect(docBlocks({ id: "y", body: "| Vai trò | Tỷ lệ |\n| Sales | {{rate_solo}}% |" }, { rate_solo: "15" })[0]).toMatchObject({ sign: false, rows: [[[{ text: "Vai trò", b: true }], [{ text: "Tỷ lệ", b: true }]], [[{ text: "Sales" }], [{ text: "15", key: "rate_solo" }, { text: "%" }]]] });
  });
  it("so với mẫu theo từng từ", () => {
    expect(wordDiff("nghỉ 2 thứ Bảy", "nghỉ 4 thứ Bảy mỗi tháng").filter((d) => d.op)).toEqual([{ text: "2", op: "del" }, { text: "4", op: "add" }, { text: " mỗi tháng", op: "add" }]);
    expect(wordDiff("giống", "giống")).toEqual([{ text: "giống" }]);
  });
  it("che số giấy tờ, giữ 4 số cuối", () => {
    expect(maskSecret("001000000001")).toBe("••••••••0001");
    expect(maskSecret("12345")).toBe("••••");
    expect(maskValues({ id_number: "001000000001", bank_account: "0001234567", full_name: "A" })).toEqual({ id_number: "••••••••0001", bank_account: "••••••4567", full_name: "A" });
  });
  it("file Word đúng cấu trúc zip, chữ đặc biệt không làm hỏng XML", () => {
    const f = buildDocx(docBlocks({ id: "x", title: "Điều 1", body: "Công ty {{company_name}}\n| A | B |\n| | |" }, { company_name: "A & B <Co>" }));
    expect(f.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 3, 4]));
    expect(f.readUInt16LE(f.length - 22 + 10)).toBe(5);
    const at = f.indexOf("word/document.xml", 0, "latin1"), xml = inflateRawSync(f.subarray(at + 17, at + 17 + f.readUInt32LE(at - 12))).toString("utf8");
    expect(xml).toContain("A &amp; B &lt;Co&gt;");
    expect(xml).toMatch(/<\/w:document>$/);
  });
});

describe("theo dõi hợp đồng", () => {
  const row = (o: Partial<ContractRow>): ContractRow => ({ id: "c1", employeeId: "e1", templateId: "t", kind: "LABOR", number: "1", docDate: "2027-03-11", startDate: "2027-03-11", endDate: "2028-03-10", termMonths: 12, status: "SIGNED", ...o });
  it("nhắc trước khi hết thử việc 7 ngày, hết hạn hợp đồng 30 ngày; ký tiếp rồi thì thôi", () => {
    const at = (cs: ContractRow[], today: string, e: Partial<Employee> = {}, s = {}) => contractAlert({ ...EMP, ...e }, cs, today, s)?.kind;
    expect(at([], "2027-03-02")).toBeUndefined();
    expect(at([], "2027-03-03")).toBe("PROBATION");
    expect(at([], "2027-03-02", {}, { probationNotice: 10 })).toBe("PROBATION");
    expect(at([], "2027-03-20")).toBe("EXPIRED");
    expect(at([], "2027-09-01")).toBeUndefined(); // vào làm từ trước khi dùng mục này
    expect(at([row({})], "2027-03-05")).toBeUndefined();
    expect(at([row({})], "2028-02-08")).toBeUndefined();
    expect(at([row({})], "2028-02-09")).toBe("EXPIRING");
    expect(at([row({})], "2028-03-11")).toBe("EXPIRED");
    expect(at([row({}), row({ id: "c2", startDate: "2028-03-11", endDate: undefined, termMonths: 0 })], "2028-02-20")).toBeUndefined();
    expect(at([row({})], "2028-02-20", { endDate: "2028-03-10" })).toBeUndefined(); // nghỉ việc đúng ngày hết hạn
    expect(at([row({ status: "CANCELLED" })], "2027-03-05")).toBe("PROBATION");
  });
  it("đếm số lần xác định thời hạn", () => {
    const cs = [row({}), row({ id: "c2", startDate: "2028-03-11", endDate: "2029-03-10" }), row({ id: "c3", status: "DRAFT" }), row({ id: "c4", termMonths: 0 }), row({ id: "c5", employeeId: "khác" })];
    expect(fixedTerms(cs, "e1")).toBe(2);
  });
  it("lương, chức danh đổi sau khi ký → cần phụ lục; ký phụ lục rồi thì hết", () => {
    const main = row({ signedValues: { title: "Nhân viên Sales", base_salary: "10.000.000", insurance_base: "5.700.000", allowance: "1.000.000 đồng/tháng, gồm tiền ăn, điện thoại" } });
    expect(contractDrift([main], EMP, [LV])).toEqual([]);
    const up = { ...LV, id: "l2", fromMonth: "2027-07", baseSalary: 12_000_000 };
    expect(contractDrift([main], EMP, [up, LV])).toEqual([{ key: "base_salary", label: "Lương cơ bản", from: "10.000.000", to: "12.000.000" }]);
    const annex = row({ id: "p1", kind: "OTHER", parentId: "c1", startDate: "2027-07-01", signedValues: { base_salary: "12.000.000" } });
    expect(contractDrift([main, annex], EMP, [up, LV])).toEqual([]);
    expect(contractDrift([main, { ...annex, status: "DRAFT" }], EMP, [up, LV])).toHaveLength(1);
    expect(contractDrift([], EMP, [up])).toEqual([]);
  });
  it("gợi ý loại hợp đồng tiếp theo và mẫu theo phòng ban", () => {
    expect(nextKind(EMP, [], "2027-01-10", [])).toBe("PROBATION");
    expect(nextKind(EMP, [row({ kind: "PROBATION" })], "2027-03-05", [])).toBe("LABOR");
    expect(nextKind(EMP, [row({})], "2027-04-01", [])).toBe("COMMISSION");
    expect(nextKind(EMP, [row({}), row({ id: "p", kind: "COMMISSION" })], "2027-04-01", [{ key: "title", label: "", from: "", to: "" }])).toBe("OTHER");
    const t = (id: string, o: Partial<ContractTemplate> = {}): ContractTemplate => ({ id, kind: "LABOR", name: id, sections: [], departments: [], active: true, sort: 10, ...o });
    const ts = [t("chung"), t("sales", { departments: ["SALES"], sort: 20 }), t("cũ", { active: false, sort: 1 })];
    expect(defaultTemplate(ts, "LABOR", "SALES")?.id).toBe("sales");
    expect(defaultTemplate(ts, "LABOR", "OPERATIONS")?.id).toBe("chung");
  });
});
