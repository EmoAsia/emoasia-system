"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { audit } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { transportData, transportStd } from "@/lib/data/transport";
import { SIMPLE_TABS, expandSimple, type SimpleIssue } from "@/lib/import/catalog-simple";
import { planTemplateImport, type TabSummary, type TemplateIssue } from "@/lib/import/catalog-template";
import { batchSummary, loadExisting, writeRoutes, writeTemplatePlan } from "@/lib/import/catalog-template-write";
import { topIssues } from "@/lib/import/parse";
import { readTemplateXlsx, XlsxError } from "@/lib/import/xlsx";
import { canImportCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/** Import danh mục theo mẫu .xlsx (D22 GĐ3): chạy thử → xem chênh lệch → nhập */

const MAX_BYTES = 10_000_000;

export interface TemplatePreview {
  ok: true;
  fileName: string;
  tabs: Record<string, TabSummary | undefined>;
  issues: (TemplateIssue | SimpleIssue)[];
  ignoredSheets: string[];
  canImport: boolean;
}
type Fail = { ok?: false; error: string };

async function plan(form: FormData) {
  const me = await requireUser();
  if (!canImportCatalog(me)) throw new Error("Chỉ Quản trị / Quản lý được import danh mục");
  const f = form.get("file");
  if (!f || typeof f !== "object" || !("arrayBuffer" in f) || f.size === 0) throw new Error("Chọn file .xlsx");
  if (f.size > MAX_BYTES) throw new Error("File quá lớn (tối đa 10 MB)");
  if (!/\.xlsx$/i.test(f.name)) throw new Error("Chỉ nhận file .xlsx (Google Sheets: Tệp › Tải xuống › Microsoft Excel)");
  let read;
  try {
    read = await readTemplateXlsx(await f.arrayBuffer());
  } catch (e) {
    throw new Error(e instanceof XlsxError ? e.message : "Không đọc được file .xlsx");
  }
  const [ex, td, std] = await Promise.all([loadExisting(), transportData(), transportStd()]);
  const today = todayISO();
  const x = expandSimple(read.simple, read.book, ex, { routes: td.routes, vehicles: td.vehicles, ...std }, today);
  // Chỉ sửa giá / tuyến xe (hoặc không đổi gì) thì không có tab nào cho phần kiểm tra theo mã
  const simple = Object.keys(read.simple).length > 0;
  const p = planTemplateImport(x.book, ex, today);
  if (simple && !Object.keys(x.book).length) p.issues = p.issues.filter((i) => i.tab !== "FILE");
  // Sheet gọn luôn có mặt trong bảng kết quả kèm số dòng đã đọc, kể cả khi không đổi gì
  if (x.routeTab) p.tabs.ROUTES = x.routeTab;
  for (const t of SIMPLE_TABS) {
    const n = x.read[t], s = p.tabs[t];
    if (n !== undefined) p.tabs[t] = { create: 0, update: 0, deactivate: 0, changes: [], ...s, read: n, unchanged: Math.max(0, n - (s ? s.create + s.update + s.deactivate : 0)) };
  }
  for (const [t, sh] of Object.entries(read.book)) { const s = p.tabs[t as keyof typeof p.tabs]; if (s && sh) s.read = sh.rows.length; }
  const issues = [...x.issues, ...p.issues];
  return { me, file: f, ex, ignored: read.ignored, p, issues, routes: x.routes, routeCodes: td.routes.map((r) => r.code), hasErrors: issues.some((i) => i.level === "error") };
}

/** Chạy thử: đọc + kiểm tra + so chênh lệch, KHÔNG ghi gì */
export async function previewTemplateImport(form: FormData): Promise<TemplatePreview | Fail> {
  try {
    const { file, ignored, p, ex, issues, hasErrors } = await plan(form);
    // Người dùng nhìn theo tên, không theo mã
    const nameOf = new Map([...ex.products.map((x) => [x.code, x.name] as const), ...p.ops.products.filter((x) => !x.id).map((x) => [x.code, String(x.values.name)] as const)]);
    const supOf = new Map([...ex.suppliers.map((x) => [x.code.toUpperCase(), x.name] as const), ...p.ops.suppliers.map((x) => [x.code, String(x.values.name ?? x.code)] as const)]);
    const named = (t: string) => t.replace(/[A-Z0-9_]+(?:-[A-Z0-9_]+)+/g, (c) => nameOf.get(c) ?? supOf.get(c) ?? c);
    const tabs: TemplatePreview["tabs"] = { ...p.tabs };
    for (const k of ["PRODUCTS", "SUPPLIER_PRODUCTS", "RATES", "ROOMS", "SERVICES"]) if (tabs[k]) tabs[k] = { ...tabs[k]!, changes: tabs[k]!.changes.map((c) => ({ ...c, key: named(c.key), fields: c.fields?.map((f) => (f.field === "NCC" ? { ...f, to: supOf.get(f.to) ?? f.to } : f)) })) };
    return { ok: true, fileName: file.name, tabs, issues: topIssues(issues).map((i) => ({ ...i, message: named(i.message) })), ignoredSheets: ignored, canImport: !hasErrors };
  } catch (e) {
    unstable_rethrow(e); // hết phiên → về trang đăng nhập
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}

/** Nhập: đọc lại file (không tin kết quả chạy thử phía trình duyệt), lỗi → không ghi gì */
export async function runTemplateImport(form: FormData): Promise<{ ok: true; batchId: string; summary: ReturnType<typeof batchSummary> } | Fail> {
  try {
    if (form.get("confirm") !== "on") throw new Error("Tick xác nhận đã xem kết quả chạy thử");
    const { me, file, ex, p, routes, routeCodes, hasErrors } = await plan(form);
    if (hasErrors) throw new Error("File còn lỗi — chạy thử lại để xem");
    const { batchId } = await writeTemplatePlan(p, ex, { userId: me.id, fileName: file.name, extra: (q) => writeRoutes(q, routes, routeCodes) });
    const summary = batchSummary(p);
    await audit(me.id, "catalog", batchId, "import_template", { fileName: file.name, ...summary });
    revalidatePath("/", "layout");
    return { ok: true, batchId, summary };
  } catch (e) {
    unstable_rethrow(e); // hết phiên → về trang đăng nhập
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}
