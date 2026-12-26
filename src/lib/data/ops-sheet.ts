import { GUIDE_PAYEE_CATEGORIES, guideIdOf, selectableSupplier, supplierStatus } from "@/lib/domain/suppliers";
import type { Supplier } from "@/lib/domain/catalog";
import type { Resource } from "@/lib/domain/resources";
import type { OpsService } from "@/lib/domain/types";
import { PayError } from "./pay-guard";
import type { Query } from "./sql";

export type Payee = { supplierId: string | null; resourceId: string | null; supplierName: string; contact?: string };

/** Ô chọn NCC gửi id hồ sơ NCC hoặc `guide:<id danh bạ>` → giá trị lưu vào dòng dịch vụ */
export function resolvePayee(cat: { suppliers: Supplier[]; resources: Resource[] }, key: string, category: OpsService["category"], old?: Pick<OpsService, "supplierId" | "resourceId">): { error: string } | Payee | undefined {
  const guideId = guideIdOf(key);
  if (guideId) {
    const guide = cat.resources.find((x) => x.id === guideId && x.kind === "GUIDE");
    if (!guide || (old?.resourceId !== guide.id && (!guide.active || !GUIDE_PAYEE_CATEGORIES.includes(category)))) return { error: "Guide này không chọn được cho loại dịch vụ này" };
    return { supplierId: null, resourceId: guide.id, supplierName: guide.name, contact: guide.phone };
  }
  const sup = cat.suppliers.find((x) => x.id === key);
  if (!sup) return undefined;
  if (!selectableSupplier(sup) && sup.id !== old?.supplierId) return { error: `${sup.name} đang ${supplierStatus(sup) === "BLOCKED" ? "bị chặn" : "ngưng dùng"} — chọn NCC khác` };
  return { supplierId: sup.id, resourceId: null, supplierName: sup.name, contact: [sup.contactName, sup.phone].filter(Boolean).join(" · ") || undefined };
}

export const samePayee = (a: { supplierId?: string | null; resourceId?: string | null }, b: { supplierId?: string | null; resourceId?: string | null }) =>
  (a.supplierId ?? null) === (b.supplierId ?? null) && (a.resourceId ?? null) === (b.resourceId ?? null);

/**
 * Người khác vừa bấm Hoàn tất tour thì số đã chốt: khoá booking trước khi sửa dòng dịch vụ
 * (booking → dịch vụ, cùng thứ tự với đường trả tiền và Gửi cập nhật).
 */
export async function stillOperating(q: Query, bookingId: string): Promise<void> {
  const [x] = await q<{ s: string }>("SELECT ops_status AS s FROM app.booking WHERE id = $1 FOR NO KEY UPDATE", [bookingId]);
  if (x?.s !== "IN_PROGRESS") throw new PayError("Tour vừa được hoàn tất, tải lại trang");
}
