"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db, getUser } from "@/lib/data/repo";
import { insertRow, nullify, updateRow } from "@/lib/data/rows";
import { patchSettings as store } from "@/lib/data/settings-store";
import { sql } from "@/lib/data/sql";
import { openWork, openWorkText } from "@/lib/domain/open-work";
import { changeRates } from "@/lib/domain/commission";
import { addDays, todayISO } from "@/lib/domain/dates";
import { stripThousands } from "@/lib/domain/money-text";
import { PROFIT_RATES, ROLES, TEAMS } from "@/lib/domain/types";
import { normVehicleRules, vehicleRulesError, type VehicleRule } from "@/lib/domain/quote-auto";
import { cleanAiModels } from "@/lib/domain/ai-models";
import { canEditOps, canManageBusinessSettings, canWorkAsSales, isAdmin } from "@/lib/rbac";
import { revokeUserApiTokens } from "@/lib/auth/api-token";
import { generateTempPassword, hashPassword } from "@/lib/auth/password";
import { revokeUserSessions } from "@/lib/auth/session";
import { forbidWhileImpersonating, requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string };

const opt = z.string().trim().optional().transform((v) => (v ? v : undefined));
/** Ô số: nhận dấu nghìn ("26.000") và dấu phẩy thập phân ("17,5"); ô trống là lỗi, không phải 0 */
const numIn = (msg: string, min: number, max: number, { int = false, thousands = true } = {}) =>
  z.preprocess(
    (v) => {
      if (typeof v !== "string") return v;
      const s = String(thousands ? stripThousands(v) : v).trim().replace(",", ".");
      return s === "" ? NaN : Number(s);
    },
    z.number({ invalid_type_error: msg }).min(min, msg).max(max, msg).refine((v) => !int || Number.isInteger(v), msg),
  );
/** % không có dấu nghìn: "12.345" là 12,345 */
const pct = numIn("Nhập số từ 0 đến 100", 0, 100, { thousands: false });

function fe(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

const UserSchema = z
  .object({
    name: z.string().trim().min(2, "Nhập tên"),
    nickname: opt,
    email: z.string().trim().toLowerCase().email("Email không hợp lệ"),
    role: z.enum(ROLES),
    salesCode: opt,
    codeTag: opt,
    whatsapp: opt,
    rateSolo: pct,
    ratePairMain: pct,
    ratePairSub: pct,
    ratesFrom: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "Ngày không hợp lệ").optional(),
    kpiTarget: numIn("Nhập số không âm", 0, 1e13),
    google: z.string().optional(),
    password: z.string().optional(),
    active: z.string().optional(),
  })
  .refine((v) => v.google || v.password, { message: "Chọn ít nhất 1 cách đăng nhập", path: ["google"] });

export async function saveUser(userId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!isAdmin(me)) return { error: "Chỉ Quản trị được sửa người dùng" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const parsed = UserSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const d = await db();
  if (d.users.some((u) => u.email.toLowerCase() === v.email && u.id !== userId)) return { fieldErrors: { email: "Email đã tồn tại" } };
  const data = {
    name: v.name,
    nickname: v.nickname,
    email: v.email,
    role: v.role,
    salesCode: v.salesCode,
    codeTag: v.codeTag,
    whatsapp: v.whatsapp,
    rateSolo: v.rateSolo / 100,
    ratePairMain: v.ratePairMain / 100,
    ratePairSub: v.ratePairSub / 100,
    kpiTarget: v.kpiTarget,
    loginMethods: [v.google ? "google" : null, v.password ? "password" : null].filter(Boolean) as ("google" | "password")[],
    teams: TEAMS.filter((t) => form.get(`team_${t}`)),
    active: !!v.active,
  };
  if (userId) {
    const u = await getUser(userId);
    if (!u) return { error: "Không tìm thấy" };
    if (u.id === me.id && !data.active) return { error: "Không thể tự khoá tài khoản của mình" };
    // Quản trị duy nhất tự đổi vai trò → không còn ai vào được Quản trị để đặt lại
    if (u.id === me.id && data.role !== "ADMIN" && !d.users.some((x) => x.id !== me.id && x.active && x.role === "ADMIN"))
      return { fieldErrors: { role: "Bạn là Quản trị duy nhất — đặt người khác làm Quản trị trước" }, error: "Không thể tự bỏ quyền Quản trị duy nhất" };
    const query = (await sql()).query;
    // Đổi tỷ lệ: tour về trước ngày áp dụng giữ tỷ lệ cũ, mặc định áp cho tour về từ ngày mai
    const rates = { solo: data.rateSolo, main: data.ratePairMain, support: data.ratePairSub }, was = { solo: u.rateSolo, main: u.ratePairMain, support: u.ratePairSub };
    const from = rates.solo !== was.solo || rates.main !== was.main || rates.support !== was.support ? v.ratesFrom || addDays(todayISO(), 1) : undefined;
    await updateRow(query, "app_user", u.id, { ...nullify(data, ["nickname", "salesCode", "codeTag", "whatsapp"]), ...(from ? { rateHistory: JSON.stringify(changeRates(u, rates, from)) } : {}) });
    await audit(me.id, "app_user", u.id, "update", { role: data.role, teams: data.teams, active: data.active, loginMethods: data.loginMethods, ...(from ? { rates: { from: was, to: rates, endFrom: from } } : {}) });
    if (!data.active) {
      // khoá → mất quyền ngay
      await revokeUserSessions(u.id);
      await revokeUserApiTokens(query, u.id, me.id);
    } else if (u.email.toLowerCase() !== data.email || u.loginMethods.some((m) => !data.loginMethods.includes(m))) {
      // đổi email / bỏ cách đăng nhập → phiên và kết nối AI mở theo cách cũ hết dùng
      await revokeUserSessions(u.id, u.id === me.id);
      if (u.id !== me.id) await revokeUserApiTokens(query, u.id, me.id);
    }
  } else {
    const id = await insertRow((await sql()).query, "app_user", data);
    await audit(me.id, "app_user", id, "create", { email: data.email, role: data.role });
  }
  revalidatePath("/admin/users");
  // Vừa khoá, hoặc đổi sang vai trò không làm được việc cũ, mà còn việc → nhắc chuyển cho người khác (việc không tự chuyển)
  const was = userId ? d.users.find((u) => u.id === userId) : undefined;
  let left = "";
  if (was?.active) {
    const w = openWork(was.id, d, todayISO()), now = { ...was, ...data };
    const keepsSales = canWorkAsSales(now) || !canWorkAsSales(was), keepsOps = canEditOps(now) || !canEditOps(was);
    left = openWorkText({ requests: keepsSales ? 0 : w.requests, sales: keepsSales ? 0 : w.sales, ops: keepsOps ? 0 : w.ops });
  }
  return { ok: true, notice: left ? `${data.name} còn ${left} — chuyển cho người khác` : undefined };
}

const SettingsSchema = z.object({
  usdRate: numIn("Tỷ giá VND / 1 USD, vd. 26000", 1000, 1_000_000),
  profitRate: z.enum(PROFIT_RATES),
  highMarginThreshold: pct,
  minMarginB2C: pct,
  minMarginGroup10: pct,
  minMarginGroup20: pct,
  minMarginB2B: pct.optional(),
  minMarginOTA: pct.optional(),
  oldPricePct: pct.optional(),
  requestSources: z.string(),
  paymentMethods: z.string(),
  fundHolders: z.string(),
  depositPercent: pct.optional(),
  childPct: pct.optional(),
  childAirPct: pct.optional(),
  childFrom: numIn("Tuổi từ 1 đến 17", 1, 17, { int: true }).optional(),
  adultFrom: numIn("Tuổi từ 2 đến 18", 2, 18, { int: true }).optional(),
  quoteValidDays: numIn("Số ngày từ 1 đến 365", 1, 365, { int: true }).optional(),
  serviceCutoffDays: numIn("Số ngày từ 0 đến 60", 0, 60, { int: true }).optional(),
  companyWhatsapp: z.string().trim().max(50).optional(),
  companyEmail: z.string().trim().max(200).optional(),
  companyWebsite: z.string().trim().max(200).optional(),
  companyName: z.string().trim().max(100).optional(),
  companyAddress: z.string().trim().max(200).optional(),
  companyBranch: z.string().trim().max(200).optional(),
  companyPhone: z.string().trim().max(50).optional(),
  invoicePaymentInfo: z.string().trim().max(2000).optional(),
}).partial();

const patchSettings = async (patch: Parameters<typeof store>[1]) => (await sql()).tx((q) => store(q, patch));

/** Thông số kinh doanh (Quản trị + Quản lý) — không đụng feature flag */
export async function saveSettings(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageBusinessSettings(me)) return { error: "Chỉ Quản trị / Quản lý được sửa thông số kinh doanh" };
  const blockedS = await forbidWhileImpersonating();
  if (blockedS) return { error: blockedS };
  // Mỗi tab (giá & báo giá / công ty & invoice / danh mục chọn) gửi riêng phần của mình → chỉ ghi các ô có trên form
  const raw = Object.fromEntries(form);
  const parsed = SettingsSchema.safeParse(raw);
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const list = (s: string) => [...new Set(s.split("\n").map((x) => x.trim()).filter(Boolean))];
  const { childFrom, adultFrom } = parsed.data;
  if (childFrom !== undefined && adultFrom !== undefined && adultFrom <= childFrom) return { fieldErrors: { adultFrom: "Phải lớn hơn tuổi bắt đầu tính trẻ em" } };
  const patch: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(parsed.data)) if (k in raw) patch[k] = k === "requestSources" || k === "paymentMethods" || k === "fundHolders" ? list(String(val)) : val;
  if (!Object.keys(patch).length) return { error: "Không có thông số nào để lưu" };
  const old = await patchSettings(() => patch);
  await audit(me.id, "setting", undefined, "update", { from: Object.fromEntries(Object.keys(patch).map((k) => [k, old[k] ?? null])), to: patch });
  revalidatePath("/", "layout");
  return { ok: true };
}

const VehicleRulesSchema = z.array(
  z.object({ maxPax: z.number().int().nullable(), seats: z.number().int(), count: z.number().int() }),
);

/** Quy tắc chọn loại xe / số xe theo số khách khi báo giá (Quản trị + Quản lý) */
export async function saveVehicleRules(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageBusinessSettings(me)) return { error: "Chỉ Quản trị / Quản lý được sửa thông số kinh doanh" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("vehicleRules") ?? "[]"));
  } catch {
    return { fieldErrors: { vehicleRules: "Dữ liệu không hợp lệ" } };
  }
  const parsed = VehicleRulesSchema.safeParse(raw);
  if (!parsed.success) return { fieldErrors: { vehicleRules: "Nhập số nguyên cho mọi ô" } };
  const err = vehicleRulesError(parsed.data);
  if (err) return { fieldErrors: { vehicleRules: err } };
  const rules: VehicleRule[] = normVehicleRules(parsed.data);
  const old = await patchSettings(() => ({ vehicleRules: rules }));
  await audit(me.id, "setting", undefined, "vehicle_rules", { from: old.vehicleRules ?? null, to: rules });
  revalidatePath("/", "layout");
  return { ok: true };
}

const FeeSchema = z.object({
  fees: z.array(z.object({
    method: z.string().trim().min(1).max(100),
    pct: z.number({ invalid_type_error: "Nhập % từ 0 đến 20" }).min(0, "Nhập % từ 0 đến 20").max(20, "Nhập % từ 0 đến 20"),
    fixed: z.number({ invalid_type_error: "Số cố định từ 0 đến 10.000.000" }).min(0, "Số cố định từ 0 đến 10.000.000").max(10_000_000, "Số cố định từ 0 đến 10.000.000"),
  })).max(50),
  auto: z.string().max(100),
});

/** Phí thanh toán thu thêm khách theo phương thức, và phương thức tự thêm vào invoice mới (Quản trị + Quản lý) */
export async function savePaymentFees(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageBusinessSettings(me)) return { error: "Chỉ Quản trị / Quản lý được sửa thông số kinh doanh" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  let raw: unknown;
  try { raw = JSON.parse(String(form.get("paymentFees") ?? "")); } catch { return { fieldErrors: { paymentFees: "Dữ liệu không hợp lệ" } }; }
  const p = FeeSchema.safeParse(raw);
  if (!p.success) return { fieldErrors: { paymentFees: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" } };
  const paymentFees = p.data.fees.filter((x) => x.pct > 0 || x.fixed > 0);
  if (p.data.auto && !paymentFees.some((x) => x.method === p.data.auto)) return { fieldErrors: { paymentFees: `${p.data.auto} chưa có mức phí — nhập phí hoặc chọn Không tự thêm` } };
  const patch = { paymentFees, invoiceFeeMethod: p.data.auto };
  const old = await patchSettings(() => patch);
  await audit(me.id, "setting", undefined, "payment_fees", { from: { paymentFees: old.paymentFees ?? null, invoiceFeeMethod: old.invoiceFeeMethod ?? null }, to: patch });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Bật / tắt tính năng (feature flag) — chỉ Quản trị */
export async function saveFeatures(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!isAdmin(me)) return { error: "Chỉ Quản trị được bật / tắt tính năng" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const flags = { quotes: !!form.get("featureQuotes"), chatReply: !!form.get("featureChatReply"), mcp: !!form.get("featureMcp"), finance: !!form.get("featureFinance"), releaseMenu: !!form.get("featureReleaseMenu"), emailSend: !!form.get("featureEmailSend"), passportScan: !!form.get("featurePassportScan"), tasks: !!form.get("featureTasks"), aiAssist: !!form.get("featureAiAssist"), aiQuote: !!form.get("featureAiQuote") };
  const merge = (o: Record<string, unknown>) => ({ ...((o.features ?? {}) as Record<string, unknown>), ...flags });
  const old = await patchSettings((o) => ({ features: merge(o) }));
  const oldFeatures = (old.features ?? {}) as Record<string, unknown>;
  const features = merge(old);
  await audit(me.id, "setting", undefined, "features", { from: oldFeatures, to: features });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Model Claude cho từng tác vụ AI (Quản trị › Tích hợp) — chỉ lưu tác vụ khác mặc định (Haiku) */
export async function saveAiModels(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!isAdmin(me)) return { error: "Chỉ Quản trị được chọn model AI" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const aiModels = cleanAiModels(Object.fromEntries(form));
  const old = await patchSettings(() => ({ aiModels }));
  await audit(me.id, "setting", undefined, "ai_models", { from: old.aiModels ?? null, to: aiModels });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** AI (MCP) theo vai trò: ô `ai:<ROLE>:read` / `ai:<ROLE>:write` — Ghi cần Đọc (docs/MCP.md) */
export async function saveAiAccess(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!isAdmin(me)) return { error: "Chỉ Quản trị được đặt quyền AI" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const mcpAccess = Object.fromEntries(
    ROLES.map((r) => {
      const read = !!form.get(`ai:${r}:read`);
      return [r, { read, write: read && !!form.get(`ai:${r}:write`) }];
    }),
  );
  const old = await patchSettings(() => ({ mcpAccess }));
  await audit(me.id, "setting", undefined, "ai_access", { from: old.mcpAccess ?? null, to: mcpAccess });
  revalidatePath("/", "layout");
  return { ok: true };
}

export type TempPasswordState = { error?: string; tempPassword?: string };

/** Quản trị đặt mật khẩu tạm: người dùng phải đổi ở lần đăng nhập đầu; mọi phiên và kết nối AI cũ bị thu hồi, hết tạm khoá */
export async function setTempPassword(userId: string): Promise<TempPasswordState> {
  const me = await requireUser();
  if (!isAdmin(me)) return { error: "Chỉ Quản trị được đặt mật khẩu tạm" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const u = await getUser(userId);
  if (!u) return { error: "Không tìm thấy người dùng" };
  const temp = generateTempPassword();
  const methods = [...new Set([...u.loginMethods, "password"])];
  const { query } = await sql();
  await query(`UPDATE app.app_user SET password_hash = $2, must_change_password = true, login_methods = $3 WHERE id = $1`, [u.id, await hashPassword(temp), methods]);
  const email = u.email.toLowerCase();
  await query("DELETE FROM app.rate_limit WHERE starts_with(key, $1) OR key = $2", [`login:${email}:`, `login-email:${email}`]);
  await revokeUserSessions(u.id);
  await revokeUserApiTokens(query, u.id, me.id);
  await audit(me.id, "app_user", u.id, "temp_password_set");
  revalidatePath("/admin/users");
  return { tempPassword: temp };
}

/** Đăng xuất 1 người khỏi mọi thiết bị và ngắt kết nối AI (mất máy, nghi lộ tài khoản); không đụng mật khẩu */
export async function signOutEverywhere(userId: string): Promise<{ error?: string; ok?: boolean }> {
  const me = await requireUser();
  if (!isAdmin(me)) return { error: "Chỉ Quản trị được đăng xuất người khác" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const u = await getUser(userId);
  if (!u) return { error: "Không tìm thấy người dùng" };
  await revokeUserSessions(u.id, u.id === me.id);
  await revokeUserApiTokens((await sql()).query, u.id, me.id);
  await audit(me.id, "app_user", u.id, "signed_out_everywhere");
  return { ok: true };
}

const KpiTiersSchema = z
  .array(z.object({ name: z.string().trim().min(1).max(50), minRevenue: z.number().min(0), bonus: z.number().min(0), bonusPercent: z.number().min(0).max(100) }))
  .min(1);

/** Bậc thưởng KPI theo doanh thu tháng (Quản trị + Quản lý) — thay cả bảng, ghi audit kèm bảng cũ để hoàn tác */
export async function saveKpiTiers(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageBusinessSettings(me)) return { error: "Chỉ Quản trị / Quản lý được sửa bậc KPI" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("kpiTiers") ?? "[]"));
  } catch {
    return { fieldErrors: { kpiTiers: "Dữ liệu không hợp lệ" } };
  }
  const parsed = KpiTiersSchema.safeParse(raw);
  if (!parsed.success) return { fieldErrors: { kpiTiers: "Mỗi dòng cần tên và số không âm (% thưởng ≤ 100)" } };
  const tiers = [...parsed.data].sort((a, b) => a.minRevenue - b.minRevenue);
  if (new Set(tiers.map((t) => t.minRevenue)).size !== tiers.length) return { fieldErrors: { kpiTiers: "Hai bậc trùng mức doanh thu" } };
  if (new Set(tiers.map((t) => t.name.toLowerCase())).size !== tiers.length) return { fieldErrors: { kpiTiers: "Hai bậc trùng tên" } };
  const before = (await db()).kpiTiers;
  await (await sql()).tx(async (q) => {
    await q("DELETE FROM app.kpi_tier");
    for (const t of tiers) await insertRow(q, "kpi_tier", t);
  });
  await audit(me.id, "kpi_tier", undefined, "replace", { from: before, to: tiers });
  revalidatePath("/", "layout");
  return { ok: true };
}
