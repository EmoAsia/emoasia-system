import { randomUUID } from "node:crypto";
import { insertMany } from "./rows";
import { createSeed } from "./seed";
import type { Sql } from "./sql";

/** Thứ tự xoá (con trước cha) */
const TABLES_DELETE = [
  "audit_log", "supplier_payment", "ops_service", "ops_log", "traveller", "payment", "document_link", "follow_up",
] as const;

/** Nạp dữ liệu GIẢ (chỉ dùng cho demo / local). Id trong seed được đổi sang UUID. */
export async function seedDatabase(s: Sql, opts: { force?: boolean } = {}) {
  const existing = await s.query<{ n: number }>("SELECT count(*)::int AS n FROM app.app_user");
  if (existing[0].n > 0 && !opts.force) return false;

  const seed = createSeed();
  const map = new Map<string, string>();
  const uuid = (id?: string) => {
    if (!id) return id;
    if (!map.has(id)) map.set(id, randomUUID());
    return map.get(id)!;
  };
  const remap = <T extends object>(o: T): Record<string, unknown> => {
    const r: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) r[k] = k === "id" || k.endsWith("Id") ? uuid(v as string) : v;
    return r;
  };

  await s.tx(async (q) => {
    for (const t of TABLES_DELETE) await q(`DELETE FROM app.${t}`);
    await q("UPDATE app.request SET booking_id = NULL");
    await q("DELETE FROM app.booking");
    await q("DELETE FROM app.request");
    await q("DELETE FROM app.kpi_tier");
    await q("DELETE FROM app.setting");
    await q("DELETE FROM app.app_user");

    await insertMany(q, "app_user", seed.users.map(remap));
    await insertMany(q, "request", seed.requests.map((r) => ({ ...remap(r), bookingId: undefined })));
    await insertMany(q, "booking", seed.bookings.map(remap));
    for (const r of seed.requests.filter((x) => x.bookingId)) {
      await q("UPDATE app.request SET booking_id = $1 WHERE id = $2", [uuid(r.bookingId), uuid(r.id)]);
    }
    await insertMany(q, "follow_up", seed.followUps.map(remap));
    await insertMany(q, "document_link", seed.documents.map(remap));
    await insertMany(q, "payment", seed.payments.map(remap));
    await insertMany(q, "traveller", seed.travellers.map(remap));
    await insertMany(q, "ops_service", seed.services.map(remap));
    await insertMany(q, "supplier_payment", seed.supplierPayments.map(remap));
    await insertMany(q, "ops_log", seed.opsLogs.map(remap));
    await insertMany(q, "kpi_tier", seed.kpiTiers.map((t) => ({ ...t })));
    await q("INSERT INTO app.setting (id, value) VALUES (1, $1)", [JSON.stringify(seed.settings)]);
  });
  return true;
}
