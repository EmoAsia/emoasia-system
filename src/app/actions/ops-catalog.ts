"use server";

import { catalogData, db, getBooking } from "@/lib/data/repo";
import { citiesData } from "@/lib/data/cities";
import { PRODUCT_TO_SERVICE } from "@/lib/domain/catalog";
import { cityTerms } from "@/lib/domain/city";
import { slimPrices, slimProduct } from "@/lib/domain/catalog-slim";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { ServiceCategory } from "@/lib/domain/types";
import { GUIDE_PAYEE_CATEGORIES, GUIDE_PREFIX, selectableSupplier, supplierStatus, supplierTypes } from "@/lib/domain/suppliers";
import { packRows } from "@/lib/pack-rows";
import { canOperateBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { OpsCatalogData } from "@/app/(app)/bookings/[id]/ops/service-form";

/**
 * Danh mục cho hộp thoại Thêm / Sửa dịch vụ ở phiếu điều tour — tải khi mở hộp thoại (không gửi kèm trang):
 * dịch vụ đúng loại (+ dịch vụ đang dùng ở booking), giá (cả giá NCC) còn hiệu lực từ ~1 tháng trước ngày đi / hôm nay,
 * NCC ưu tiên của các dịch vụ đó, danh sách NCC chọn được.
 */
export async function loadOpsCatalog(bookingId: string, category: ServiceCategory): Promise<OpsCatalogData | { error: string }> {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canOperateBooking(user, b)) return { error: "Không có quyền điều hành booking này" };
  const [d, cat, cities] = await Promise.all([db(), catalogData(), citiesData()]);
  const today = todayISO();
  const services = d.services.filter((v) => v.bookingId === b.id);
  const usedIds = new Set(services.filter((v) => v.productId).map((v) => v.productId!));
  const products = cat.products.filter((p) => usedIds.has(p.id) || (p.active && PRODUCT_TO_SERVICE[p.category] === category)).map((p) => slimProduct(p));
  const ids = new Set(products.map((p) => p.id));
  const cityName = new Map(cities.map((c) => [c.id, c.nameEn]));
  return {
    products: packRows(products),
    prices: packRows(slimPrices(cat.productPrices, addDays(b.startDate && b.startDate < today ? b.startDate : today, -31), ids, { withSupplier: true })),
    supplierProducts: cat.supplierProducts.filter((l) => ids.has(l.productId)).map(({ productId, supplierId, preferred, active }) => ({ productId, supplierId, preferred, active })),
    // NCC chọn được + NCC đang gắn ở booking này (kể cả đã ngưng, để còn hiện)
    suppliers: [...d.suppliers
      .filter((x) => selectableSupplier(x) || services.some((v) => v.supplierId === x.id))
      .map((x) => ({ id: x.id, name: x.name, code: x.code, types: supplierTypes(x), status: supplierStatus(x), city: x.cityId ? cityName.get(x.cityId) : undefined, contact: [x.contactName, x.phone].filter(Boolean).join(" · ") || undefined })),
    // Guide trong danh bạ: làm dịch vụ hoặc mua vé hộ — không cần hồ sơ NCC
    ...d.resources
      .filter((r) => r.kind === "GUIDE" && ((r.active && GUIDE_PAYEE_CATEGORIES.includes(category)) || services.some((v) => v.resourceId === r.id)))
      .map((r) => ({ id: `${GUIDE_PREFIX}${r.id}`, name: r.name, code: "", types: ["GUIDE" as const], status: "ACTIVE" as const, city: [r.region, r.languages].filter(Boolean).join(" · ") || undefined, contact: r.phone }))],
    cities: cities.map((c) => ({ id: c.id, name: c.nameVi, terms: cityTerms(c).join(" ") })),
    guideRates: category === "GUIDE" ? Object.fromEntries(d.resources.filter((r) => r.kind === "GUIDE" && r.dailyRate).map((r) => [r.id, Number(r.dailyRate)])) : {},
  };
}
