"use server";

import { parsePolicy, policyText, type CancelTier } from "@/lib/domain/cancel-policy";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-dialog";
import { citiesData } from "@/lib/data/cities";
import { audit, db } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { supplierExtras } from "@/lib/data/suppliers";
import {
  CONTACT_ROLES, PAYMENT_METHODS, SUPPLIER_CODE_RE, SUPPLIER_STATUSES, SUPPLIER_TYPES, maskAccount, similarSupplier, suggestSupplierCode, supplierKey,
  type SupplierStatus, type SupplierType,
  payeeKey,
} from "@/lib/domain/suppliers";
import { canChangeSupplierCode, canEditSuppliers, canManageSupplierBank, canManageSupplierStatus, canVerifySupplierBank } from "@/lib/rbac";
import { notifyRoles } from "@/lib/data/trip-notify";
import { keepNewer, pickOf } from "@/lib/form-merge";
import { requireUser } from "@/lib/session";

const opt = z.string().trim().max(2000).transform((v) => v || null);
const optNum = (max: number) => z.union([z.literal("").transform(() => null), z.coerce.number().min(0).max(max)]);
const errors = (e: z.ZodError) => ({ fieldErrors: Object.fromEntries(e.issues.map((i) => [String(i.path[0]), i.message])) });
const touch = (id?: string) => {
  revalidatePath("/suppliers");
  if (id) revalidatePath(`/suppliers/${id}`);
  revalidatePath("/catalog");
};
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const activeOf = (st: SupplierStatus) => st === "ACTIVE" || st === "DRAFT";

const SupplierSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên").max(200),
  code: z.string().trim().toUpperCase().max(40).optional().transform((v) => v || undefined),
  legalName: opt, taxCode: opt, address: opt, website: opt, paymentTerms: opt, note: opt,
  cityId: z.string().trim().optional().transform((v) => (v && isUuid(v) ? v : null)),
  currency: z.enum(["VND", "USD"]).default("VND"),
  paymentMethod: z.union([z.literal("").transform(() => null), z.enum(PAYMENT_METHODS)]).default(""),
  paymentDays: optNum(365),
  depositPct: optNum(100),
  /** "14:50,7:100" (cancel-policy.ts); không gửi = giữ nguyên */
  cancelPolicy: z.string().max(200).optional().superRefine((v, ctx) => { const r = parsePolicy(v ?? ""); if ("error" in r) ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.error }); }),
  rating: z.union([z.literal("").transform(() => null), z.coerce.number().int().min(1).max(5)]).default(""),
  star: z.union([z.literal("").transform(() => null), z.coerce.number().int().min(1, "Hạng sao 1–6").max(6, "Hạng sao 1–6")]).default(""),
  status: z.enum(SUPPLIER_STATUSES).optional(),
});

/** Tạo / sửa NCC (hồ sơ). Ops tạo → nháp; đổi trạng thái chỉ Ops Manager / Quản lý; đổi mã chỉ Quản lý */
export async function saveSupplier(id: string | undefined, _: ActionState, form: FormData): Promise<ActionState & { id?: string }> {
  const user = await requireUser();
  if (!canEditSuppliers(user)) return { error: "Bạn không có quyền" };
  const p = SupplierSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const types = form.getAll("types").map(String).filter((t): t is SupplierType => (SUPPLIER_TYPES as readonly string[]).includes(t));
  if (!types.length) return { fieldErrors: { types: "Chọn ít nhất 1 loại" } };
  const d = await db();
  const old = id ? d.suppliers.find((s) => s.id === id) : undefined;
  if (id && !old) return { error: "Không tìm thấy" };
  const v = p.data;
  const clash = old && keepNewer(form, SupplierSchema, v, { ...(v.cancelPolicy === undefined ? {} : { cancelPolicy: policyText(old.cancelPolicy) }), ...pickOf(old, ["name", "legalName", "taxCode", "address", "website", "paymentTerms", "note", "cityId", "currency", "paymentMethod", "paymentDays", "depositPct", "rating", "star", "status"]) });
  if (clash) return clash;
  if (d.suppliers.some((s) => s.id !== id && supplierKey(s.name) === supplierKey(v.name))) return { fieldErrors: { name: "Đã có nhà cung cấp tên này" } };

  const cities = await citiesData();
  const city = v.cityId ? cities.find((c) => c.id === v.cityId) : undefined;
  let code = old?.code;
  if (!old || (v.code && v.code !== old.code && canChangeSupplierCode(user))) {
    code = v.code ?? suggestSupplierCode(v.name, types[0], city?.code, d.suppliers.map((s) => s.code));
    if (!SUPPLIER_CODE_RE.test(code)) return { fieldErrors: { code: "Mã chỉ gồm chữ in hoa, số, - và _, 2–40 ký tự" } };
    if (d.suppliers.some((s) => s.id !== id && s.code.toUpperCase() === code!.toUpperCase())) return { fieldErrors: { code: "Mã đã được dùng" } };
  }
  let status: SupplierStatus = old?.status ?? (canManageSupplierStatus(user) ? "ACTIVE" : "DRAFT");
  if (v.status && canManageSupplierStatus(user)) status = v.status;

  const policy = v.cancelPolicy === undefined ? undefined : (parsePolicy(v.cancelPolicy) as { tiers: CancelTier[] }).tiers;
  const row = {
    ...(policy ? { cancelPolicy: policy.length ? JSON.stringify(policy) : null } : {}),
    name: v.name, code, legalName: v.legalName, taxCode: v.taxCode, address: v.address, website: v.website, paymentTerms: v.paymentTerms, note: v.note,
    cityId: city?.id ?? null, region: city?.region ?? old?.region ?? null, currency: v.currency, paymentMethod: v.paymentMethod, paymentDays: v.paymentDays,
    depositPct: v.depositPct, rating: v.rating, star: v.star, types, category: old?.category ?? null, status, active: activeOf(status),
  };
  const q = (await sql()).query;
  let sid = id;
  if (id) {
    await updateRow(q, "supplier", id, row);
    if (old!.name !== v.name) await q("UPDATE app.fin_account SET name = 'Trả trước · ' || $2 WHERE supplier_id = $1 AND NOT EXISTS (SELECT 1 FROM app.fin_account a WHERE a.supplier_id IS DISTINCT FROM $1 AND lower(a.name) = lower('Trả trước · ' || $2))", [id, v.name]);
    await audit(user.id, "supplier", id, "update", { name: v.name, ...(old!.code !== code ? { code: [old!.code, code] } : {}), ...(old!.status !== status ? { status: [old!.status, status] } : {}), ...(policy && policyText(old!.cancelPolicy) !== policyText(policy) ? { cancelPolicy: [policyText(old!.cancelPolicy) || null, policyText(policy) || null] } : {}) });
  } else {
    sid = await insertRow(q, "supplier", { ...row, createdById: user.id });
    await audit(user.id, "supplier", sid, "create", { name: v.name, code, status });
  }
  touch(sid);
  return { ok: true, id: sid };
}

/** Tạo NCC nhanh từ Phiếu điều tour: chỉ tên + loại (+ thành phố, SĐT) → NCC nháp */
export async function quickCreateSupplier(input: { name: string; type: string; cityId?: string; phone?: string; force?: boolean }): Promise<{ id?: string; name?: string; code?: string; similar?: { id: string; name: string; code: string }; error?: string }> {
  const user = await requireUser();
  if (!canEditSuppliers(user)) return { error: "Bạn không có quyền tạo nhà cung cấp" };
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 200) return { error: "Nhập tên nhà cung cấp" };
  if (!(SUPPLIER_TYPES as readonly string[]).includes(input.type)) return { error: "Chọn loại" };
  const d = await db();
  const same = d.suppliers.find((s) => supplierKey(s.name) === supplierKey(name));
  if (same) return { similar: { id: same.id, name: same.name, code: same.code }, error: "Đã có nhà cung cấp này" };
  if (!input.force) {
    const near = similarSupplier(name, d.suppliers.map((s) => s.name));
    const s = near ? d.suppliers.find((x) => x.name === near) : undefined;
    if (s) return { similar: { id: s.id, name: s.name, code: s.code } };
  }
  const city = input.cityId ? (await citiesData()).find((c) => c.id === input.cityId) : undefined;
  const code = suggestSupplierCode(name, input.type as SupplierType, city?.code, d.suppliers.map((s) => s.code));
  const q = (await sql()).query;
  const id = await insertRow(q, "supplier", {
    name, code, types: [input.type], status: "DRAFT", active: true, cityId: city?.id ?? null, region: city?.region ?? null, createdById: user.id,
  });
  const phone = input.phone?.trim();
  if (phone) await insertRow(q, "supplier_contact", { supplierId: id, name, role: "RESERVATION", phone: phone.slice(0, 50), isPrimary: true });
  await audit(user.id, "supplier", id, "create", { name, code, status: "DRAFT", quick: true });
  touch(id);
  return { id, name, code };
}

export async function setSupplierStatus(id: string, status: SupplierStatus): Promise<{ error?: string }> {
  const user = await requireUser();
  if (!canManageSupplierStatus(user)) return { error: "Bạn không có quyền" };
  if (!(SUPPLIER_STATUSES as readonly string[]).includes(status)) return { error: "Trạng thái không hợp lệ" };
  const s = (await db()).suppliers.find((x) => x.id === id);
  if (!s) return { error: "Không tìm thấy" };
  await updateRow((await sql()).query, "supplier", id, { status, active: activeOf(status) });
  await audit(user.id, "supplier", id, "status", { status: [s.status, status] });
  touch(id);
  return {};
}

// ---------------- Người liên hệ ----------------

const ContactSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên").max(200),
  role: z.enum(CONTACT_ROLES),
  phone: opt, email: z.union([z.literal("").transform(() => null), z.string().trim().email("Email không hợp lệ")]), whatsapp: opt, note: opt,
  isPrimary: z.enum(["on"]).optional(),
});

async function supplierOf(id: string) {
  return (await db()).suppliers.find((s) => s.id === id);
}

export async function saveContact(supplierId: string, contactId: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canEditSuppliers(user)) return { error: "Bạn không có quyền" };
  if (!(await supplierOf(supplierId))) return { error: "Không tìm thấy NCC" };
  const p = ContactSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const old = contactId ? (await supplierExtras()).contacts.find((x) => x.id === contactId && x.supplierId === supplierId) : undefined;
  if (contactId && !old) return { error: "Không tìm thấy" };
  const clash = old && keepNewer(form, ContactSchema, p.data, pickOf(old, ["name", "role", "phone", "email", "whatsapp", "note"]));
  if (clash) return clash;
  const q = (await sql()).query;
  const v = { ...p.data, isPrimary: p.data.isPrimary === "on" };
  if (v.isPrimary) await q("UPDATE app.supplier_contact SET is_primary = false WHERE supplier_id = $1", [supplierId]);
  if (contactId) {
    await updateRow(q, "supplier_contact", contactId, v);
  } else {
    const n = await q<{ n: number }>("SELECT count(*)::int AS n FROM app.supplier_contact WHERE supplier_id = $1", [supplierId]);
    await insertRow(q, "supplier_contact", { supplierId, ...v, isPrimary: v.isPrimary || n[0].n === 0 });
  }
  await audit(user.id, "supplier", supplierId, contactId ? "contact_update" : "contact_create", { name: v.name, role: v.role });
  touch(supplierId);
  return { ok: true };
}

export async function deleteContact(supplierId: string, contactId: string) {
  const user = await requireUser();
  if (!canEditSuppliers(user)) return;
  await (await sql()).query("DELETE FROM app.supplier_contact WHERE id = $1 AND supplier_id = $2", [contactId, supplierId]);
  await audit(user.id, "supplier", supplierId, "contact_delete", { contactId });
  touch(supplierId);
}

// ---------------- Tài khoản ngân hàng (Kế toán / Quản lý) ----------------

const BankSchema = z.object({
  bankName: z.string().trim().min(1, "Nhập ngân hàng").max(200),
  accountNo: z.string().trim().min(4, "Nhập số tài khoản").max(40).regex(/^[0-9A-Za-z .-]+$/, "Số tài khoản không hợp lệ"),
  accountName: opt, branch: opt, note: opt,
  currency: z.enum(["VND", "USD"]).default("VND"),
  isDefault: z.enum(["on"]).optional(),
});

/** Thêm / đổi số tài khoản, ngân hàng, chủ tài khoản → chưa xác minh, báo Kế toán + Quản lý (đổi số nhận tiền là cách lừa hay gặp nhất) */
export async function saveBank(supplierId: string, bankId: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canManageSupplierBank(user)) return { error: "Chỉ Kế toán / Quản lý sửa tài khoản ngân hàng NCC" };
  const s = await supplierOf(supplierId);
  if (!s) return { error: "Không tìm thấy NCC" };
  const p = BankSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const old = bankId ? (await supplierExtras()).banks.find((b) => b.id === bankId && b.supplierId === supplierId) : undefined;
  if (bankId && !old) return { error: "Không tìm thấy" };
  const clash = old && keepNewer(form, BankSchema, p.data, pickOf(old, ["bankName", "accountNo", "accountName", "branch", "note", "currency"]));
  if (clash) return clash;
  const v = { ...p.data, accountNo: p.data.accountNo.replace(/\s+/g, " "), isDefault: p.data.isDefault === "on" };
  const changed = !old || old.accountNo !== v.accountNo || old.bankName !== v.bankName || (old.accountName ?? null) !== v.accountName;
  const fresh = { enteredById: user.id, verifiedById: null, verifiedAt: null };
  let nid = bankId;
  await (await sql()).tx(async (q) => {
    if (v.isDefault) await q("UPDATE app.supplier_bank_account SET is_default = false WHERE supplier_id = $1", [supplierId]);
    if (bankId) await updateRow(q, "supplier_bank_account", bankId, { ...v, ...(changed ? fresh : {}) });
    else {
      const [n] = await q<{ n: number }>("SELECT count(*)::int AS n FROM app.supplier_bank_account WHERE supplier_id = $1", [supplierId]);
      nid = await insertRow(q, "supplier_bank_account", { supplierId, ...v, ...fresh, isDefault: v.isDefault || n.n === 0 });
    }
    if (changed) {
      const what = old ? `đổi tài khoản của NCC ${s.name}: ${old.bankName} ${maskAccount(old.accountNo)} → ${v.bankName} ${maskAccount(v.accountNo)}` : `thêm tài khoản của NCC ${s.name}: ${v.bankName} ${maskAccount(v.accountNo)}`;
      await notifyRoles(q, ["ACCOUNTANT", "MANAGER"], user.id, `${user.name} ${what}. Gọi NCC theo số đã có để kiểm tra trước khi trả`, `/suppliers/${supplierId}`);
    }
  });
  if (old) await audit(user.id, "supplier", supplierId, "bank_update", { bankId, ...(changed ? { accountNo: [old.accountNo, v.accountNo], bankName: [old.bankName, v.bankName], unverified: true } : {}) });
  else await audit(user.id, "supplier", supplierId, "bank_create", { bankId: nid, bankName: v.bankName, accountNo: v.accountNo });
  touch(supplierId);
  return { ok: true };
}

/** `accountNo`: số người bấm đang nhìn thấy — vừa bị đổi thì không xác minh nhầm số mới */
export async function verifyBank(supplierId: string, bankId: string, accountNo: string): Promise<{ error?: string }> {
  const user = await requireUser();
  if (!canManageSupplierBank(user)) return { error: "Bạn không có quyền" };
  const b = (await supplierExtras()).banks.find((x) => x.id === bankId && x.supplierId === supplierId);
  if (!b) return { error: "Không tìm thấy" };
  if (!canVerifySupplierBank(user, b)) return { error: "Bạn vừa nhập tài khoản này — nhờ người khác hoặc Quản lý xác minh" };
  const q = (await sql()).query;
  const r = await q("UPDATE app.supplier_bank_account SET verified_by_id = $3, verified_at = now() WHERE id = $1 AND supplier_id = $2 AND account_no = $4 AND entered_by_id IS NOT DISTINCT FROM $5 RETURNING id", [bankId, supplierId, user.id, accountNo, b.enteredById ?? null]);
  if (!r.length) return { error: "Số tài khoản vừa được đổi — tải lại trang rồi kiểm lại" };
  await audit(user.id, "supplier", supplierId, "bank_verify", { bankId });
  touch(supplierId);
  return {};
}

export async function deleteBank(supplierId: string, bankId: string) {
  const user = await requireUser();
  if (!canManageSupplierBank(user)) return;
  const old = (await supplierExtras()).banks.find((b) => b.id === bankId && b.supplierId === supplierId);
  if (!old) return;
  await (await sql()).query("DELETE FROM app.supplier_bank_account WHERE id = $1", [bankId]);
  await audit(user.id, "supplier", supplierId, "bank_delete", { bankName: old.bankName, accountNo: old.accountNo });
  touch(supplierId);
}

// ---------------- Hợp đồng (Ops Manager / Quản lý) ----------------

const ContractSchema = z.object({
  code: z.string().trim().toUpperCase().max(40).optional().transform((v) => v || undefined),
  title: opt, fileUrl: z.union([z.literal("").transform(() => null), z.string().trim().url("Link không hợp lệ").max(1000).refine((v) => /^https?:\/\//i.test(v), "Link phải bắt đầu bằng http(s)://")]),
  cancellationPolicy: opt, childPolicy: opt, note: opt,
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
  currency: z.enum(["VND", "USD"]).default("VND"),
  active: z.enum(["on"]).optional(),
});

export async function saveContract(supplierId: string, contractId: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canManageSupplierStatus(user)) return { error: "Bạn không có quyền" };
  const s = await supplierOf(supplierId);
  if (!s) return { error: "Không tìm thấy NCC" };
  const p = ContractSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const all = (await supplierExtras()).contracts;
  const old = contractId ? all.find((c) => c.id === contractId && c.supplierId === supplierId) : undefined;
  if (contractId && !old) return { error: "Không tìm thấy" };
  const clash = old && keepNewer(form, ContractSchema, p.data, pickOf(old, ["title", "fileUrl", "cancellationPolicy", "childPolicy", "note", "validFrom", "validTo", "currency", "active"]));
  if (clash) return clash;
  if (p.data.validTo < p.data.validFrom) return { fieldErrors: { validTo: "Ngày kết thúc trước ngày bắt đầu" } };
  const code = p.data.code ?? `${s.code}-${p.data.validFrom.slice(0, 4)}`;
  if (!SUPPLIER_CODE_RE.test(code)) return { fieldErrors: { code: "Mã chỉ gồm chữ in hoa, số, - và _" } };
  if (all.some((c) => c.id !== contractId && c.code.toUpperCase() === code)) return { fieldErrors: { code: "Mã hợp đồng đã có" } };
  const v = { ...p.data, code, active: contractId ? !!p.data.active : true };
  const q = (await sql()).query;
  if (contractId) {
    await updateRow(q, "supplier_contract", contractId, v);
  } else {
    await insertRow(q, "supplier_contract", { supplierId, ...v });
  }
  await audit(user.id, "supplier", supplierId, contractId ? "contract_update" : "contract_create", { code, validFrom: v.validFrom, validTo: v.validTo });
  touch(supplierId);
  return { ok: true };
}

export async function deleteContract(supplierId: string, contractId: string) {
  const user = await requireUser();
  if (!canManageSupplierStatus(user)) return;
  await (await sql()).query("DELETE FROM app.supplier_contract WHERE id = $1 AND supplier_id = $2", [contractId, supplierId]);
  await audit(user.id, "supplier", supplierId, "contract_delete", { contractId });
  touch(supplierId);
}

// ---------------- Gộp tên NCC gõ tay ----------------

/**
 * Gắn các dịch vụ điều tour có tên NCC gõ tay (chưa có supplier_id) cùng khoá tên vào 1 NCC trong danh mục.
 * `supplierId` trống → tạo NCC nháp từ tên đó. Ghi audit_log danh sách dịch vụ để hoàn tác.
 */
export async function linkFreeTextSupplier(name: string, supplierId: string | null, type?: string): Promise<{ error?: string; count?: number; supplierId?: string }> {
  const user = await requireUser();
  if (!canManageSupplierStatus(user)) return { error: "Chỉ Ops Manager / Quản lý gộp tên NCC" };
  const key = supplierKey(name);
  if (!key) return { error: "Tên không hợp lệ" };
  const d = await db();
  let sup = supplierId ? d.suppliers.find((s) => s.id === supplierId) : undefined;
  if (supplierId && !sup) return { error: "Không tìm thấy NCC" };
  const ids = d.services.filter((s) => !payeeKey(s) && s.supplierName && supplierKey(s.supplierName) === key).map((s) => s.id);
  const reqIds = d.supplierRequests.filter((r) => !r.supplierId && supplierKey(r.supplierName) === key).map((r) => r.id);
  if (!ids.length && !reqIds.length) return { error: "Không còn dịch vụ nào mang tên này" };
  const q = (await sql()).query;
  if (!sup) {
    const t = (SUPPLIER_TYPES as readonly string[]).includes(type ?? "") ? (type as SupplierType) : "OTHER";
    const nm = name.trim().replace(/\s+/g, " ");
    const code = suggestSupplierCode(nm, t, undefined, d.suppliers.map((s) => s.code));
    const id = await insertRow(q, "supplier", { name: nm, code, types: [t], status: "DRAFT", active: true, createdById: user.id });
    await audit(user.id, "supplier", id, "create", { name: nm, code, status: "DRAFT", fromFreeText: true });
    sup = { id, name: nm, code, active: true };
  }
  if (ids.length) await q("UPDATE app.ops_service SET supplier_id = $1, supplier_name = $2 WHERE id = ANY($3::uuid[])", [sup.id, sup.name, ids]);
  if (reqIds.length) await q("UPDATE app.supplier_request SET supplier_id = $1 WHERE id = ANY($2::uuid[])", [sup.id, reqIds]);
  await audit(user.id, "supplier", sup.id, "link_free_text", { name, services: ids, requests: reqIds });
  touch(sup.id);
  revalidatePath("/operations/payables");
  return { count: ids.length, supplierId: sup.id };
}
