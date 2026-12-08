"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { planHasErrors, planTemplateImport, type TabSummary, type TemplateIssue, type TemplateTab } from "@/lib/import/catalog-template";
import { batchSummary, loadExisting, writeTemplatePlan } from "@/lib/import/catalog-template-write";
import { readTemplateXlsx } from "@/lib/import/xlsx";
import { canImportCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/** Import danh mục theo mẫu .xlsx (D22 GĐ3): chạy thử → xem chênh lệch → nhập */

const MAX_BYTES = 10_000_000;

export interface TemplatePreview {
  ok: true;
  fileName: string;
  tabs: Partial<Record<TemplateTab, TabSummary>>;
  issues: TemplateIssue[];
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
    throw new Error(e instanceof Error && /quá/.test(e.message) ? e.message : "Không đọc được file .xlsx");
  }
  const ex = await loadExisting();
  return { me, file: f, ex, ignored: read.ignored, p: planTemplateImport(read.book, ex, todayISO()) };
}

/** Chạy thử: đọc + kiểm tra + so chênh lệch, KHÔNG ghi gì */
export async function previewTemplateImport(form: FormData): Promise<TemplatePreview | Fail> {
  try {
    const { file, ignored, p } = await plan(form);
    return { ok: true, fileName: file.name, tabs: p.tabs, issues: p.issues.slice(0, 500), ignoredSheets: ignored, canImport: !planHasErrors(p) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}

/** Nhập: đọc lại file (không tin kết quả chạy thử phía trình duyệt), lỗi → không ghi gì */
export async function runTemplateImport(form: FormData): Promise<{ ok: true; batchId: string; summary: ReturnType<typeof batchSummary> } | Fail> {
  try {
    if (form.get("confirm") !== "on") throw new Error("Tick xác nhận đã xem kết quả chạy thử");
    const { me, file, ex, p } = await plan(form);
    if (planHasErrors(p)) throw new Error("File còn lỗi — chạy thử lại để xem");
    const { batchId } = await writeTemplatePlan(p, ex, { userId: me.id, fileName: file.name });
    const summary = batchSummary(p);
    await audit(me.id, "catalog", batchId, "import_template", { fileName: file.name, ...summary });
    revalidatePath("/", "layout");
    return { ok: true, batchId, summary };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}
