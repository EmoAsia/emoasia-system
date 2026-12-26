import "server-only";
import { z } from "zod";
import { decryptSecret, encryptionAvailable, encryptSecret } from "../crypto";
import type { Query } from "../data/sql";
import { todayISO } from "../domain/dates";
import type { EmployeeProfile } from "./contract";
import { hrSql, list } from "./repo";

/**
 * Thông tin cá nhân của nhân viên. Số CCCD, số tài khoản mã hoá trong DB; chỉ đọc khi mở hồ sơ, lập hợp đồng, xuất file chuyển lương,
 * không nằm trong `Employee` nên không theo danh sách nhân viên xuống màn hình.
 */
export const NO_KEY = "Bản thử không có khoá mã hoá, nhập trên bản chính";

type Raw = Omit<EmployeeProfile, "idNumber" | "bankAccount" | "locked"> & { idNumberEnc?: string; bankAccountEnc?: string; bankAccount?: string };
/** Giải mã; môi trường không có khoá (bản preview) thì undefined */
export function openSecret(enc?: string): string | undefined {
  if (!enc) return undefined;
  try { return decryptSecret(enc); } catch { return undefined; }
}

export async function loadProfile(q: Query, employeeId: string): Promise<EmployeeProfile> {
  const [r] = await list<Raw>(q, "SELECT birth_date, gender, phone, address, tax_code, social_insurance_no, id_issued_on, id_number_enc, bank_account_enc, bank_account FROM app.hr_employee WHERE id = $1", [employeeId]);
  if (!r) return {};
  const { idNumberEnc, bankAccountEnc, bankAccount: plain, ...rest } = r;
  const idNumber = openSecret(idNumberEnc), bankAccount = openSecret(bankAccountEnc) ?? plain;
  return { ...rest, idNumber, bankAccount, ...((idNumberEnc && !idNumber) || (bankAccountEnc && !bankAccount) ? { locked: true } : {}) };
}

/** Số tài khoản để xuất file chuyển lương */
export async function bankAccounts(ids: string[]): Promise<Map<string, string>> {
  const rows = await list<{ id: string; bankAccountEnc?: string; bankAccount?: string }>((await hrSql()).query, "SELECT id, bank_account_enc, bank_account FROM app.hr_employee WHERE id = ANY($1::uuid[])", [ids]);
  return new Map(rows.flatMap((r) => { const v = openSecret(r.bankAccountEnc) ?? r.bankAccount; return v ? [[r.id, v] as const] : []; }));
}

/* ---------------- Ghi ---------------- */

const text = (max: number) => z.string().trim().max(max, `Tối đa ${max} chữ`).transform((v) => v || null);
const code = (re: RegExp, msg: string) => z.string().transform((v) => v.replace(/[\s.-]/g, "").toUpperCase()).refine((v) => !v || re.test(v), msg).transform((v) => v || null);
const past = z.string().trim().refine((v) => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && v >= "1900-01-01" && v <= todayISO()), "Chọn ngày đã qua").transform((v) => v || null);
const PROFILE = {
  birthDate: past,
  gender: z.enum(["", "M", "F"]).transform((v) => v || null),
  phone: z.string().trim().refine((v) => !v || /^\+?[\d\s.()-]{8,20}$/.test(v), "Số điện thoại chưa đúng").transform((v) => v || null),
  address: text(300),
  taxCode: code(/^(\d{10}|\d{12}|\d{13})$/, "Mã số thuế 10, 12 hoặc 13 số"),
  socialInsuranceNo: code(/^(\d{10}|\d{12})$/, "Số sổ BHXH 10 hoặc 12 số"),
  idIssuedOn: past,
  idNumber: code(/^(\d{12}|[A-Z]\d{6,8})$/, "CCCD 12 số (người nước ngoài: số hộ chiếu)"),
  bankAccount: code(/^[A-Z0-9]{4,30}$/, "Chỉ gồm chữ và số"),
};
export type ProfileKey = keyof typeof PROFILE;
export const PROFILE_KEYS = Object.keys(PROFILE) as ProfileKey[];
export type ProfilePatch = Partial<Record<ProfileKey, string | null>>;

/** Đọc các ô thông tin cá nhân có trên form; ô không có thì giữ nguyên trong DB */
export function readProfile(raw: Record<string, unknown>): { patch: ProfilePatch } | { fieldErrors: Record<string, string> } {
  const patch: ProfilePatch = {}, fieldErrors: Record<string, string> = {};
  for (const k of PROFILE_KEYS) {
    if (typeof raw[k] !== "string") continue;
    const r = PROFILE[k].safeParse(raw[k]);
    if (r.success) patch[k] = r.data;
    else fieldErrors[k] = r.error.issues[0].message;
  }
  return Object.keys(fieldErrors).length ? { fieldErrors } : { patch };
}

/** Bỏ ô không đổi, để không ghi đè và nhật ký chỉ nêu ô thật sự sửa */
export const profileChanges = (now: EmployeeProfile, patch: ProfilePatch): ProfilePatch => Object.fromEntries(Object.entries(patch).filter(([k, v]) => (now[k as ProfileKey] ?? null) !== v));

/** Đổi số CCCD / tài khoản mà môi trường này không có khoá mã hoá */
export const secretBlocked = (patch: ProfilePatch) => (["idNumber", "bankAccount"] as const).find((k) => patch[k] && !encryptionAvailable());

/** Phần cá nhân → cột DB, số giấy tờ đã mã hoá */
export function profileCols({ idNumber, bankAccount, ...rest }: ProfilePatch): Record<string, string | null> {
  return {
    ...rest,
    ...(idNumber !== undefined ? { idNumberEnc: idNumber && encryptSecret(idNumber) } : {}),
    ...(bankAccount !== undefined ? { bankAccountEnc: bankAccount && encryptSecret(bankAccount), bankAccount: null } : {}),
  };
}

/** Số tài khoản lưu từ trước khi có mã hoá: cron mã hoá nốt */
export async function encryptOldAccounts(q: Query): Promise<number> {
  if (!encryptionAvailable()) return 0;
  const rows = await q<{ id: string; bank_account: string }>("SELECT id, bank_account FROM app.hr_employee WHERE bank_account IS NOT NULL FOR UPDATE");
  for (const r of rows) await q("UPDATE app.hr_employee SET bank_account_enc = COALESCE(bank_account_enc, $2), bank_account = NULL WHERE id = $1", [r.id, encryptSecret(r.bank_account)]);
  return rows.length;
}
