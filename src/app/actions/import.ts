"use server";

import { canAdministerSystem } from "@/lib/rbac";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { buildImportPlan, reconcileDiff, type ImportFiles, type Issue, type ReconcileRow } from "@/lib/import/plan";
import { importDbState, writeImport, type ImportDbState } from "@/lib/import/write";
import { requireUser } from "@/lib/session";

export interface ImportPreview {
  ok: true;
  files: Record<keyof ImportFiles, number>;
  counts: { requests: number; followUps: number; bookings: number; customers: number; byStatus: Record<string, number>; bookingByStatus: Record<string, number> };
  skipped: { requests: number; bookings: number };
  salesCodes: { code: string; userName?: string; requests: number; bookings: number }[];
  issues: Issue[];
  errors: number;
  warnings: number;
  reconcile: (ReconcileRow & { diff: boolean })[];
  assumptions: string[];
  state: ImportDbState;
}
export type ImportResult = { ok: true; requests: number; bookings: number; followUps: number; customers: number; placeholderUsers: string[] };
type Fail = { ok?: false; error: string };

const KEYS: (keyof ImportFiles)[] = ["requests", "followUps", "bookings", "opsList"];

async function readFiles(form: FormData): Promise<ImportFiles> {
  const out: ImportFiles = {};
  for (const k of KEYS) {
    const f = form.get(k);
    if (f && typeof f === "object" && "text" in f && f.size > 0) out[k] = await f.text();
  }
  return out;
}

async function plan(form: FormData) {
  const me = await requireUser();
  if (!canAdministerSystem(me)) throw new Error("Chỉ Quản trị / Quản lý được import dữ liệu");
  const files = await readFiles(form);
  if (!files.requests && !files.bookings) throw new Error("Cần ít nhất file All Requests hoặc All Bookings");
  const from = String(form.get("from") || "2026-01-01");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error("Ngày bắt đầu không hợp lệ");
  const d = await db();
  const p = buildImportPlan(files, {
    from,
    today: todayISO(),
    users: d.users.map((u) => ({ id: u.id, name: u.name, salesCode: u.salesCode, role: u.role, rateSolo: u.rateSolo, ratePairMain: u.ratePairMain, ratePairSub: u.ratePairSub })),
  });
  return { me, files, p };
}

/** Chạy thử: đọc + kiểm tra + đối chiếu, KHÔNG ghi gì */
export async function previewImport(form: FormData): Promise<ImportPreview | Fail> {
  try {
    const { files, p } = await plan(form);
    const tally = <T extends string>(xs: T[]) => xs.reduce<Record<string, number>>((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {});
    return {
      ok: true,
      files: Object.fromEntries(KEYS.map((k) => [k, files[k]?.length ?? 0])) as Record<keyof ImportFiles, number>,
      counts: {
        requests: p.requests.length, followUps: p.followUps.length, bookings: p.bookings.length, customers: p.customers.length,
        byStatus: tally(p.requests.map((r) => r.status)), bookingByStatus: tally(p.bookings.map((b) => b.status)),
      },
      skipped: p.skipped,
      salesCodes: p.salesCodes.map(({ code, userName, requests, bookings }) => ({ code, userName, requests, bookings })),
      issues: p.issues,
      errors: p.issues.filter((i) => i.level === "error").length,
      warnings: p.issues.filter((i) => i.level === "warn").length,
      reconcile: p.reconcile.map((r) => ({ ...r, diff: reconcileDiff(r) })),
      assumptions: p.assumptions,
      state: await importDbState(),
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}

/** Nhập thật: xoá phần import cũ (và dữ liệu mẫu nếu chọn), ghi toàn bộ trong 1 transaction */
export async function runImport(form: FormData): Promise<ImportResult | Fail> {
  try {
    const { me, p } = await plan(form);
    if (form.get("confirm") !== "on") return { error: "Hãy tick xác nhận đã xem báo cáo" };
    const r = await writeImport(p, { wipeDemo: form.get("wipeDemo") === "on", actorId: me.id });
    revalidatePath("/", "layout");
    return { ok: true, ...r };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}
