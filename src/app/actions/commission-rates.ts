"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState as FormState } from "@/components/action-dialog";
import { audit, db } from "@/lib/data/repo";
import { updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { periodsToRates, ratePeriodError, ratePeriods, ratesKey, type RatePeriod } from "@/lib/domain/commission";
import type { RateChange } from "@/lib/domain/types";
import { isAdmin } from "@/lib/rbac";
import { forbidWhileImpersonating, requireUser } from "@/lib/session";

const day = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).transform((v) => v || undefined);
const pct = z.string().trim().regex(/^\d{1,3}([.,]\d{1,2})?$/).transform((v) => Number(v.replace(",", "."))).refine((v) => v <= 100).transform((v) => Number((v / 100).toFixed(4)));
const RowsSchema = z.array(z.object({ userId: z.string().uuid(), solo: pct, main: pct, support: pct, from: day, to: day })).max(500);
const SeenSchema = z.record(z.string(), z.string());
/** Ném trong transaction để không ghi dở nửa bảng */
class StaleRates extends Error { constructor(readonly userId: string) { super("stale"); } }
const err = (rates: string): FormState => ({ fieldErrors: { rates } });

/** Tỷ lệ hoa hồng của mọi sales, thay cả bảng (Quản trị). `seen` = bảng lúc mở: người khác vừa sửa thì báo, không đè */
export async function saveCommissionRates(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!isAdmin(me)) return { error: "Chỉ Quản trị được sửa tỷ lệ hoa hồng" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  let raw: unknown, rawSeen: unknown;
  try {
    raw = JSON.parse(String(form.get("rates") ?? ""));
    rawSeen = JSON.parse(String(form.get("seen") ?? ""));
  } catch {
    return err("Dữ liệu không hợp lệ");
  }
  const parsed = RowsSchema.safeParse(raw), seen = SeenSchema.safeParse(rawSeen);
  if (!parsed.success || !seen.success) return err("Mỗi dòng cần chọn sales và đủ 3 tỷ lệ từ 0 đến 100 (tối đa 2 số lẻ)");
  const users = new Map((await db()).users.map((u) => [u.id, u]));
  const byUser = new Map<string, RatePeriod[]>(Object.keys(seen.data).map((id) => [id, []]));
  for (const { userId, ...p } of parsed.data) {
    if (!byUser.has(userId)) return err("Có sales không còn trong danh sách, tải lại trang");
    byUser.get(userId)!.push(p);
  }
  for (const [id, ps] of byUser) {
    const u = users.get(id), e = ratePeriodError(ps);
    if (!u) return err("Có sales không còn trong danh sách, tải lại trang");
    if (e) return err(`${u.salesCode ?? u.name}: ${e}`);
  }
  const res = await (await sql()).tx(async (q) => {
    const changes: { id: string; from: RatePeriod[]; to: RatePeriod[] }[] = [];
    for (const [id, ps] of [...byUser].sort(([a], [b]) => a.localeCompare(b))) {
      const next = periodsToRates(ps);
      if (ratesKey(next) === seen.data[id]) continue;
      const [cur] = await q<{ rateSolo: number; ratePairMain: number; ratePairSub: number; rateHistory: RateChange[] }>(
        `SELECT rate_solo::float8 AS "rateSolo", rate_pair_main::float8 AS "ratePairMain", rate_pair_sub::float8 AS "ratePairSub", rate_history AS "rateHistory" FROM app.app_user WHERE id = $1 FOR UPDATE`, [id]);
      if (!cur || ratesKey(cur) !== seen.data[id]) throw new StaleRates(id);
      changes.push({ id, from: ratePeriods(cur), to: ratePeriods(next) });
      await updateRow(q, "app_user", id, { ...next, rateHistory: JSON.stringify(next.rateHistory) });
    }
    return { changes };
  }).catch((e: unknown) => { if (e instanceof StaleRates) return { stale: e.userId }; throw e; });
  if ("stale" in res) return err(`${users.get(res.stale)?.salesCode ?? "Tỷ lệ"} vừa có người khác sửa, tải lại trang`);
  for (const c of res.changes) await audit(me.id, "app_user", c.id, "commission_rates", { from: c.from, to: c.to });
  revalidatePath("/", "layout");
  return { ok: true };
}
