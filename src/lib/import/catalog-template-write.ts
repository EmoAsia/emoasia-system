import "server-only";
import { citiesData } from "../data/cities";
import { dbWithCatalog } from "../data/repo";
import { insertMany, insertRow, updateRow } from "../data/rows";
import { sql } from "../data/sql";
import { supplierExtras } from "../data/suppliers";
import type { Existing, TabSummary, TemplatePlan, TemplateTab } from "./catalog-template";

/** Ghi kế hoạch import theo mẫu (D22 GĐ3) trong 1 transaction + lưu lần nhập + audit_log kèm batch_id */

export async function loadExisting(): Promise<Existing> {
  const [d, ex, cities] = await Promise.all([dbWithCatalog(), supplierExtras(), citiesData()]);
  return { suppliers: d.suppliers, contacts: ex.contacts, contracts: ex.contracts, products: d.products, links: d.supplierProducts, prices: d.productPrices, cities };
}

export type BatchSummary = Partial<Record<TemplateTab, Omit<TabSummary, "changes">>> & { warnings: number };

export function batchSummary(plan: TemplatePlan): BatchSummary {
  const out: BatchSummary = { warnings: plan.issues.filter((i) => i.level === "warning").length };
  for (const [k, v] of Object.entries(plan.tabs) as [TemplateTab, TabSummary][]) out[k] = { create: v.create, update: v.update, unchanged: v.unchanged, deactivate: v.deactivate };
  return out;
}

export async function writeTemplatePlan(plan: TemplatePlan, ex: Existing, opts: { userId: string; fileName?: string }): Promise<{ batchId: string }> {
  const supId = new Map(ex.suppliers.map((s) => [s.code.toUpperCase(), s.id]));
  const prodId = new Map(ex.products.filter((p) => p.code).map((p) => [p.code!.toUpperCase(), p.id]));
  const contractId = new Map(ex.contracts.map((c) => [c.code.toUpperCase(), c.id]));
  const audits: Record<string, unknown>[] = [];
  let batchId = "";
  await (await sql()).tx(async (q) => {
    batchId = await insertRow(q, "import_batch", { kind: "catalog", fileName: opts.fileName?.slice(0, 200), createdById: opts.userId, summary: batchSummary(plan) });
    const log = (entity: string, entityId: string, action: string, detail: Record<string, unknown>) =>
      audits.push({ userId: opts.userId, entity, entityId, action, detail: { batchId, ...detail } });

    for (const s of plan.ops.suppliers) {
      if (s.id) {
        await updateRow(q, "supplier", s.id, s.values);
        log("supplier", s.id, "import_update", { code: s.code, fields: Object.keys(s.values) });
      } else {
        const id = await insertRow(q, "supplier", { ...s.values, createdById: opts.userId });
        supId.set(s.code, id);
        log("supplier", id, "import_create", { code: s.code });
      }
    }
    for (const c of plan.ops.contracts) {
      const values = { ...c.values, supplierId: supId.get(c.supplierCode) };
      if (c.id) await updateRow(q, "supplier_contract", c.id, values);
      else contractId.set(c.code, await insertRow(q, "supplier_contract", values));
      log("supplier", supId.get(c.supplierCode)!, c.id ? "import_contract_update" : "import_contract_create", { contract: c.code });
    }
    for (const g of plan.ops.contacts) {
      const sid = supId.get(g.supplierCode)!;
      const old = await q("DELETE FROM app.supplier_contact WHERE supplier_id = $1 RETURNING name, role, phone, email", [sid]);
      await insertMany(q, "supplier_contact", g.rows.map((r) => ({ ...r, supplierId: sid })));
      log("supplier", sid, "import_contacts", { before: old, count: g.rows.length });
    }
    for (const p of plan.ops.products) {
      const owner = p.supplierCode === undefined ? undefined : p.supplierCode === null ? null : supId.get(p.supplierCode);
      const values = { ...p.values, ...(owner !== undefined ? { supplierId: owner } : {}) };
      if (p.id) {
        await updateRow(q, "product", p.id, values);
        log("product", p.id, "import_update", { code: p.code, fields: Object.keys(values) });
      } else {
        const id = await insertRow(q, "product", values);
        prodId.set(p.code, id);
        log("product", id, "import_create", { code: p.code });
      }
    }
    for (const l of plan.ops.links) {
      const sid = supId.get(l.supplierCode)!;
      const pid = prodId.get(l.productCode)!;
      if (l.values.preferred) await q("UPDATE app.supplier_product SET preferred = false WHERE product_id = $1 AND supplier_id <> $2 AND preferred", [pid, sid]);
      if (l.id) await updateRow(q, "supplier_product", l.id, l.values);
      else await insertRow(q, "supplier_product", { ...l.values, supplierId: sid, productId: pid });
      log("supplier", sid, "import_product_link", { product: l.productCode, ...l.values });
    }
    for (const g of plan.ops.rates) {
      const pid = prodId.get(g.productCode)!;
      const sid = g.supplierCode ? supId.get(g.supplierCode)! : null;
      const old = await q(
        `DELETE FROM app.product_price WHERE product_id = $1 AND supplier_id IS NOT DISTINCT FROM $2::uuid
         RETURNING season, valid_from::text, valid_to::text, day_type, pax_type, min_pax, max_pax, currency, cost`,
        [pid, sid],
      );
      await insertMany(q, "product_price", g.rows.map((r) => ({ ...r.values, productId: pid, supplierId: sid, contractId: r.contractCode ? contractId.get(r.contractCode) : null })));
      log("product", pid, "price.import", { supplier: g.supplierCode, before: old, rows: g.rows.length });
    }
    await insertMany(q, "audit_log", audits);
  });
  return { batchId };
}

export interface ImportBatchRow { id: string; fileName?: string; createdById?: string; createdAt: string; summary: BatchSummary }

export async function recentBatches(limit = 10): Promise<ImportBatchRow[]> {
  const rows = await (await sql()).query<ImportBatchRow>(
    `SELECT id, file_name AS "fileName", created_by_id AS "createdById", to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt", summary
     FROM app.import_batch WHERE kind = 'catalog' ORDER BY created_at DESC LIMIT $1`,
    [limit],
  );
  return rows;
}
