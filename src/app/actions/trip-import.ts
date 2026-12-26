"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { audit, db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import type { TabSummary } from "@/lib/import/catalog-template";
import { hasHeader, parseCsv, topIssues } from "@/lib/import/parse";
import { LEGACY_SIGNATURES, buildImportPlan, reconcileDiff, type ImportFiles, type Issue, type ReconcileRow } from "@/lib/import/plan";
import { legacyToTripRows, planTripImport, tripPlanHasErrors, TRIP_TABS, TRIP_XLSX_COLUMNS, type TripIssue, type TripTab } from "@/lib/import/trip-template";
import { buildTripXlsx, loadTripExisting, tripBatchSummary, writeTripPlan, type TripBatchSummary } from "@/lib/import/trip-write";
import { readRawXlsx, readSpecXlsx, XlsxError } from "@/lib/import/xlsx";
import { isAdmin } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/** Quản trị › Import dữ liệu: nhập request / booking theo mẫu .xlsx + chuyển sheet cũ sang mẫu (docs/IMPORT.md) */

const MAX_BYTES = 10_000_000;
type Fail = { ok?: false; error: string };
const msg = (e: unknown) => (e instanceof Error ? e.message : "Lỗi không xác định");

async function admin() {
  const me = await requireUser();
  if (!isAdmin(me)) throw new Error("Chỉ Quản trị được import dữ liệu");
  return me;
}

export interface TripPreview {
  ok: true;
  fileName: string;
  tabs: Partial<Record<TripTab, TabSummary>>;
  issues: TripIssue[];
  ignoredSheets: string[];
  placeholders: string[];
  canImport: boolean;
}

async function plan(form: FormData) {
  const me = await admin();
  const f = form.get("file");
  if (!f || typeof f !== "object" || !("arrayBuffer" in f) || f.size === 0) throw new Error("Chọn file .xlsx");
  if (f.size > MAX_BYTES) throw new Error("File quá lớn (tối đa 10 MB)");
  if (!/\.xlsx$/i.test(f.name)) throw new Error("Chỉ nhận file .xlsx theo mẫu (Google Sheets: Tệp › Tải xuống › Microsoft Excel)");
  let read;
  try {
    read = await readSpecXlsx(await f.arrayBuffer(), { tabs: TRIP_TABS, columns: TRIP_XLSX_COLUMNS, noMergedNumbers: true });
  } catch (e) {
    throw new Error(e instanceof XlsxError ? e.message : "Không đọc được file .xlsx");
  }
  if (!Object.keys(read.book).length) throw new Error(`File không có tab nào của mẫu (${TRIP_TABS.join(", ")})`);
  const ex = await loadTripExisting();
  return { me, file: f, ignored: read.ignored, p: planTripImport(read.book, ex, todayISO()), batches: ex.batches };
}

/** Chạy thử: đọc + kiểm tra + so chênh lệch, KHÔNG ghi gì */
export async function previewTripImport(form: FormData): Promise<TripPreview | Fail> {
  try {
    const { file, ignored, p } = await plan(form);
    return { ok: true, fileName: file.name, tabs: p.tabs, issues: topIssues(p.issues), ignoredSheets: ignored, placeholders: p.placeholders, canImport: !tripPlanHasErrors(p) };
  } catch (e) {
    unstable_rethrow(e); // hết phiên → về trang đăng nhập
    return { error: msg(e) };
  }
}

/** Nhập: đọc lại file (không tin kết quả chạy thử phía trình duyệt), còn lỗi → không ghi gì */
export async function runTripImport(form: FormData): Promise<{ ok: true; batchId: string; summary: TripBatchSummary } | Fail> {
  try {
    if (form.get("confirm") !== "on") throw new Error("Tick xác nhận đã xem kết quả chạy thử");
    const { me, file, p, batches } = await plan(form);
    if (tripPlanHasErrors(p)) throw new Error("File còn lỗi — chạy thử lại để xem");
    const { batchId } = await writeTripPlan(p, { userId: me.id, fileName: file.name, batches });
    const summary = tripBatchSummary(p);
    await audit(me.id, "import", batchId, "import_trips", { fileName: file.name, ...summary });
    revalidatePath("/", "layout");
    return { ok: true, batchId, summary };
  } catch (e) {
    unstable_rethrow(e); // hết phiên → về trang đăng nhập
    return { error: msg(e) };
  }
}

// ---------------- Chuyển từ sheet cũ ----------------

export interface LegacyConvert {
  ok: true;
  /** Tab nhận ra: loại → "file › tab" */
  detected: Partial<Record<keyof ImportFiles, string>>;
  unknown: string[];
  counts: Record<TripTab, number>;
  skipped: { requests: number; bookings: number };
  salesCodes: { code: string; userName?: string; requests: number; bookings: number }[];
  issues: Issue[];
  errors: number;
  warnings: string[];
  reconcile: (ReconcileRow & { diff: boolean })[];
  assumptions: string[];
  fileName: string;
  /** File mẫu chuẩn đã chuyển (base64 .xlsx) */
  base64: string;
}

/**
 * Đọc các file sheet cũ (.xlsx hoặc .csv — Manage Requests, Manage Bookings, LIST OF BOOKINGS), nhận tab theo tiêu đề cột,
 * lập kế hoạch như bản import cũ rồi xuất ra file mẫu chuẩn để xem / sửa / nhập. KHÔNG ghi gì.
 */
export async function convertLegacy(form: FormData): Promise<LegacyConvert | Fail> {
  try {
    await admin();
    const files = form.getAll("files").filter((f): f is File => typeof f === "object" && "arrayBuffer" in f && f.size > 0);
    if (!files.length) throw new Error("Chọn file sheet cũ (.xlsx hoặc .csv)");
    if (files.reduce((t, f) => t + f.size, 0) > MAX_BYTES) throw new Error("Các file quá lớn (tối đa 10 MB)");
    const tables: { label: string; rows: string[][] }[] = [];
    for (const f of files) {
      if (/\.csv$/i.test(f.name)) tables.push({ label: f.name, rows: parseCsv(await f.text()) });
      else if (/\.xlsx$/i.test(f.name)) {
        try {
          for (const s of await readRawXlsx(await f.arrayBuffer())) tables.push({ label: `${f.name} › ${s.name}`, rows: s.rows });
        } catch (e) {
          throw new Error(`Không đọc được ${f.name}: ${msg(e)}`);
        }
      } else throw new Error(`${f.name}: chỉ nhận .xlsx hoặc .csv`);
    }
    const input: ImportFiles = {};
    const detected: LegacyConvert["detected"] = {};
    const unknown: string[] = [];
    for (const t of tables) {
      const hit = LEGACY_SIGNATURES.find(([, cols]) => hasHeader(t.rows, cols));
      if (!hit) { unknown.push(t.label); continue; }
      const [kind] = hit;
      if (input[kind]) throw new Error(`Có 2 bảng cùng loại: ${detected[kind]} và ${t.label} — chỉ chọn 1`);
      input[kind] = t.rows;
      detected[kind] = t.label;
    }
    if (!input.requests && !input.bookings) throw new Error("Không thấy tab All Requests hoặc All Bookings trong các file đã chọn");
    const from = String(form.get("from") || "2026-01-01");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error("Ngày bắt đầu không hợp lệ");
    const d = await db();
    const p = buildImportPlan(input, {
      from, today: todayISO(),
      users: d.users.map((u) => ({ id: u.id, name: u.name, salesCode: u.salesCode, role: u.role, rateSolo: u.rateSolo, ratePairMain: u.ratePairMain, ratePairSub: u.ratePairSub, rateHistory: u.rateHistory })),
    });
    const { rows, warnings } = legacyToTripRows(p);
    const file = await buildTripXlsx(await loadTripExisting(), rows);
    return {
      ok: true, detected, unknown,
      counts: Object.fromEntries(TRIP_TABS.map((t) => [t, rows[t].length])) as Record<TripTab, number>,
      skipped: p.skipped,
      salesCodes: p.salesCodes.map(({ code, userName, requests, bookings }) => ({ code, userName, requests, bookings })),
      issues: topIssues(p.issues, 1000),
      errors: p.issues.filter((i) => i.level === "error").length,
      warnings,
      reconcile: p.reconcile.map((r) => ({ ...r, diff: reconcileDiff(r) })),
      assumptions: p.assumptions,
      fileName: `emoasia-chuyen-tu-sheet-${todayISO()}.xlsx`,
      base64: file.toString("base64"),
    };
  } catch (e) {
    unstable_rethrow(e); // hết phiên → về trang đăng nhập
    return { error: msg(e) };
  }
}
