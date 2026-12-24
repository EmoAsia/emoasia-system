"use server";

import { z } from "zod";
import { dbWithCatalog } from "@/lib/data/repo";
import { PRODUCT_CATEGORIES, REGIONS, effectivePrice, type EffectivePrice, type ProductCategory, type ProductPrice, type Region, type Unit } from "@/lib/domain/catalog";
import { slimPrices } from "@/lib/domain/catalog-slim";
import { canViewCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/** Số dòng tối đa trả về một lần (gõ thêm để lọc) */
const LIMIT = 200;

export interface PriceLookupRow {
  id: string;
  name: string;
  vehicle?: string;
  unit: Unit;
  supplier?: string;
  price?: EffectivePrice;
}

const Input = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pax: z.number().int().min(1).max(999).optional(),
  category: z.enum(PRODUCT_CATEGORIES).optional(),
  region: z.enum(REGIONS).optional(),
  q: z.string().max(100).optional(),
});

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").toLowerCase();

/** Tra giá vốn chuẩn của các dịch vụ đang dùng theo ngày + số khách (nút "Tra giá theo ngày" ở Dịch vụ & giá) */
export async function lookupPrices(input: z.input<typeof Input>): Promise<{ rows: PriceLookupRow[]; total: number } | { error: string }> {
  const user = await requireUser();
  if (!canViewCatalog(user)) return { error: "Không có quyền xem danh mục" };
  const a = Input.safeParse(input);
  if (!a.success) return { error: "Dữ liệu tra cứu không hợp lệ" };
  const { date, pax, category, region } = a.data;
  const q = fold(a.data.q?.trim() ?? "");
  const d = await dbWithCatalog();
  const sup = new Map(d.suppliers.map((s) => [s.id, s.name]));
  const list = d.products.filter(
    (p) => p.active && (!category || p.category === (category as ProductCategory)) && (!region || p.region === (region as Region)) && (!q || fold(`${p.name} ${p.vehicle ?? ""}`).includes(q)),
  );
  const shown = list.slice(0, LIMIT);
  const ids = new Set(shown.map((p) => p.id));
  const byProduct = new Map<string, ProductPrice[]>();
  for (const x of slimPrices(d.productPrices, date, ids)) {
    const xs = byProduct.get(x.productId);
    if (xs) xs.push(x);
    else byProduct.set(x.productId, [x]);
  }
  return {
    total: list.length,
    rows: shown.map((p) => ({
      id: p.id, name: p.name, vehicle: p.vehicle, unit: p.unit, supplier: p.supplierId ? sup.get(p.supplierId) : undefined,
      price: effectivePrice(byProduct.get(p.id) ?? [], p.unit, date, pax, { oldPct: d.settings.oldPricePct }),
    })),
  };
}
