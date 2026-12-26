import "server-only";
import { insertMany, updateRow } from "../data/rows";
import { sql } from "../data/sql";
import { GUIDE_IMPORT_TAG, type ExistingGuide, type GuidePlan } from "./guides";

/** Guide đang có (kèm import_tag) để lập kế hoạch nhập lại */
export async function existingGuides(): Promise<ExistingGuide[]> {
  const rows = await (await sql()).query<{ id: string; name: string; phone: string | null; import_tag: string | null }>("SELECT id, name, phone, import_tag FROM app.resource WHERE kind = 'GUIDE'");
  return rows.map((x) => ({ id: x.id, name: x.name, phone: x.phone ?? undefined, importTag: x.import_tag ?? undefined }));
}

/** Ghi trong 1 transaction. Không xoá dòng nào (chỉ ngưng dùng) vì guide có thể đã gắn vào phiếu điều tour. */
export async function writeGuides(plan: GuidePlan): Promise<{ inserted: number; updated: number; deactivated: number }> {
  await (await sql()).tx(async (q) => {
    await insertMany(q, "resource", plan.insert.map((g) => ({ kind: "GUIDE", name: g.name, phone: g.phone, region: g.region, languages: g.languages, note: g.note, active: true, importTag: GUIDE_IMPORT_TAG })));
    for (const g of plan.update) await updateRow(q, "resource", g.id, { name: g.name, phone: g.phone ?? null, region: g.region, languages: g.languages ?? null, note: g.note ?? null, active: true });
    if (plan.deactivate.length) await q("UPDATE app.resource SET active = false WHERE id = ANY($1::uuid[])", [plan.deactivate]);
  });
  return { inserted: plan.insert.length, updated: plan.update.length, deactivated: plan.deactivate.length };
}
