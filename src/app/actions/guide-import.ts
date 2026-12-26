"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { audit } from "@/lib/data/repo";
import { buildGuidePlan } from "@/lib/import/guides";
import { existingGuides, writeGuides } from "@/lib/import/guides-write";
import { parseCsv } from "@/lib/import/parse";
import { canManageCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

type Fail = { ok?: false; error: string };
export interface GuidePreview { ok: true; insert: number; update: number; keepManual: number; deactivate: number; strippedPersonal: number; issues: { line: number; message: string }[] }

async function plan(form: FormData) {
  const me = await requireUser();
  if (!canManageCatalog(me)) throw new Error("Chỉ Quản trị / Quản lý được import danh bạ guide");
  const f = form.get("guides");
  if (!f || typeof f !== "object" || !("text" in f) || f.size === 0) throw new Error("Chọn file .csv");
  if (f.size > 5_000_000) throw new Error("File quá lớn");
  return { me, p: buildGuidePlan(parseCsv(await f.text()), await existingGuides()) };
}

/** Chạy thử: đọc + lập kế hoạch, KHÔNG ghi gì */
export async function previewGuideImport(form: FormData): Promise<GuidePreview | Fail> {
  try {
    const { p } = await plan(form);
    return { ok: true, insert: p.insert.length, update: p.update.length, keepManual: p.keepManual.length, deactivate: p.deactivate.length, strippedPersonal: p.strippedPersonal, issues: p.issues.map(({ line, message }) => ({ line, message })) };
  } catch (e) {
    unstable_rethrow(e); // hết phiên → về trang đăng nhập
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}

export async function runGuideImport(form: FormData): Promise<({ ok: true } & Awaited<ReturnType<typeof writeGuides>>) | Fail> {
  try {
    if (form.get("confirm") !== "on") throw new Error("Tick xác nhận đã xem báo cáo chạy thử");
    const { me, p } = await plan(form);
    const r = await writeGuides(p);
    await audit(me.id, "resource", undefined, "import_guides", r);
    revalidatePath("/", "layout");
    return { ok: true, ...r };
  } catch (e) {
    unstable_rethrow(e); // hết phiên → về trang đăng nhập
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}
