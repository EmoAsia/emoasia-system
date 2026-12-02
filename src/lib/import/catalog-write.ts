import "server-only";
import { insertRow, updateRow } from "../data/rows";
import { sql } from "../data/sql";
import { PRICE_LIST_IMPORT_TAG, PRICE_LIST_VALID, type ExistingProduct, type ParsedPriceRow, type PriceListPlan } from "./price-list";
import { CATALOG_IMPORT_TAG, type CatalogPlan, type ExistingCatalog, type ParsedTicket } from "./catalog";

/** Danh mục hiện có (kèm import_tag) để lập kế hoạch nhập lại */
export async function existingCatalog(): Promise<ExistingCatalog> {
  const s = await sql();
  const [suppliers, products, guides] = await Promise.all([
    s.query<{ id: string; name: string; import_tag: string | null }>("SELECT id, name, import_tag FROM app.supplier"),
    s.query<{ id: string; name: string; category: string; region: string | null; import_tag: string | null }>("SELECT id, name, category, region, import_tag FROM app.product"),
    s.query<{ id: string; name: string; phone: string | null; import_tag: string | null }>("SELECT id, name, phone, import_tag FROM app.resource WHERE kind = 'GUIDE'"),
  ]);
  return {
    suppliers: suppliers.map((x) => ({ id: x.id, name: x.name, importTag: x.import_tag ?? undefined })),
    products: products.map((x) => ({ id: x.id, name: x.name, category: x.category, region: x.region ?? undefined, importTag: x.import_tag ?? undefined })),
    guides: guides.map((x) => ({ id: x.id, name: x.name, phone: x.phone ?? undefined, importTag: x.import_tag ?? undefined })),
  };
}

export interface CatalogImportResult {
  suppliers: { inserted: number; updated: number; deactivated: number };
  tickets: { inserted: number; updated: number; deactivated: number; prices: number };
  guides: { inserted: number; updated: number; deactivated: number };
}

const ticketRow = (t: ParsedTicket) => ({ category: "TICKET", region: t.region ?? null, name: t.name, unit: "TICKET", ruleNote: t.note ?? null, active: true });

/** Ghi kế hoạch trong 1 transaction. Không xoá dòng nào (chỉ ngưng dùng) vì NCC / sản phẩm / guide có thể đã gắn vào phiếu điều tour. */
export async function writeCatalogImport(plan: CatalogPlan): Promise<CatalogImportResult> {
  const s = await sql();
  let prices = 0;
  await s.tx(async (q) => {
    for (const x of plan.suppliers.insert) {
      await insertRow(q, "supplier", { name: x.name, category: x.category, region: x.region, note: x.note, active: true, importTag: CATALOG_IMPORT_TAG });
    }
    for (const x of plan.suppliers.update) {
      await updateRow(q, "supplier", x.id, { name: x.name, category: x.category, region: x.region ?? null, note: x.note ?? null, active: true });
    }
    for (const id of plan.suppliers.deactivate) await updateRow(q, "supplier", id, { active: false });

    const putPrices = async (productId: string, t: ParsedTicket) => {
      await q("DELETE FROM app.product_price WHERE product_id = $1", [productId]);
      for (const p of t.prices) {
        await insertRow(q, "product_price", { productId, season: "NORMAL", validFrom: `${p.year}-01-01`, validTo: `${p.year}-12-31`, dayType: p.dayType, cost: p.cost, note: "Import file Tổng hợp báo giá" });
        prices++;
      }
    };
    for (const t of plan.tickets.insert) {
      const id = await insertRow(q, "product", { ...ticketRow(t), importTag: CATALOG_IMPORT_TAG });
      await putPrices(id, t);
    }
    for (const t of plan.tickets.update) {
      await updateRow(q, "product", t.id, ticketRow(t));
      await putPrices(t.id, t);
    }
    for (const id of plan.tickets.deactivate) await updateRow(q, "product", id, { active: false });

    for (const g of plan.guides.insert) {
      await insertRow(q, "resource", { kind: "GUIDE", name: g.name, phone: g.phone, region: g.region, languages: g.languages, note: g.note, active: true, importTag: CATALOG_IMPORT_TAG });
    }
    for (const g of plan.guides.update) {
      await updateRow(q, "resource", g.id, { name: g.name, phone: g.phone ?? null, region: g.region, languages: g.languages ?? null, note: g.note ?? null, active: true });
    }
    for (const id of plan.guides.deactivate) await updateRow(q, "resource", id, { active: false });
  });
  return {
    suppliers: { inserted: plan.suppliers.insert.length, updated: plan.suppliers.update.length, deactivated: plan.suppliers.deactivate.length },
    tickets: { inserted: plan.tickets.insert.length, updated: plan.tickets.update.length, deactivated: plan.tickets.deactivate.length, prices },
    guides: { inserted: plan.guides.insert.length, updated: plan.guides.update.length, deactivated: plan.guides.deactivate.length },
  };
}

// ---------------- Bảng giá chuẩn ----------------


export async function existingProducts(): Promise<ExistingProduct[]> {
  const rows = await (await sql()).query<{ id: string; name: string; category: string; region: string | null; vehicle: string | null; import_tag: string | null }>(
    "SELECT id, name, category, region, vehicle, import_tag FROM app.product",
  );
  return rows.map((x) => ({ id: x.id, name: x.name, category: x.category, region: x.region ?? undefined, vehicle: x.vehicle ?? undefined, importTag: x.import_tag ?? undefined }));
}

export interface PriceListResult {
  inserted: number;
  updated: number;
  deactivated: number;
}

const productRow = (p: ParsedPriceRow) => ({
  category: p.category, region: p.region ?? null, name: p.name, unit: p.unit, vehicle: p.vehicle ?? null, km: p.km ?? null, ruleNote: p.ruleNote ?? null, active: true,
});

/** Ghi trong 1 transaction; giá của sản phẩm import được thay bằng 1 giá theo hiệu lực đã chốt */
export async function writePriceList(plan: PriceListPlan): Promise<PriceListResult> {
  const s = await sql();
  await s.tx(async (q) => {
    const price = async (productId: string, p: ParsedPriceRow) => {
      await q("DELETE FROM app.product_price WHERE product_id = $1", [productId]);
      await insertRow(q, "product_price", {
        productId, season: "NORMAL", dayType: "ALL", validFrom: PRICE_LIST_VALID.from, validTo: PRICE_LIST_VALID.to, cost: p.cost,
        note: `Bảng giá chuẩn${p.sheetLine ? ` · dòng ${p.sheetLine}` : ""}`,
      });
    };
    for (const p of plan.insert) await price(await insertRow(q, "product", { ...productRow(p), importTag: PRICE_LIST_IMPORT_TAG }), p);
    for (const p of plan.update) {
      await updateRow(q, "product", p.id, productRow(p));
      await price(p.id, p);
    }
    for (const id of plan.deactivate) await updateRow(q, "product", id, { active: false });
  });
  return { inserted: plan.insert.length, updated: plan.update.length, deactivated: plan.deactivate.length };
}
