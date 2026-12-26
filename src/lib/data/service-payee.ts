import { GUIDE_PAYEE_CATEGORIES, guideIdOf, selectableSupplier, supplierStatus } from "@/lib/domain/suppliers";
import type { Supplier } from "@/lib/domain/catalog";
import type { Resource } from "@/lib/domain/resources";
import type { OpsService } from "@/lib/domain/types";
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
 * Công nợ suy NCC từ dòng dịch vụ: dòng đã chi / đang đề nghị trả NCC A mà đổi sang NCC B thì tiền của A thành của B.
 * Gọi trong transaction, sau khi đã khoá dòng.
 */
export async function payeeMoneyBlock(q: Query, serviceId: string, old: Pick<OpsService, "supplierId" | "resourceId" | "supplierName">, next: { supplierId?: string | null; resourceId?: string | null }): Promise<string | undefined> {
  if ((!old.supplierId && !old.resourceId) || samePayee(old, next)) return undefined;
  const [r] = await q<{ paid: boolean; asked: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM app.fin_txn WHERE ops_service_id = $1 AND voided_at IS NULL) AS paid,
            EXISTS (SELECT 1 FROM app.payment_request_line l JOIN app.payment_request r ON r.id = l.request_id WHERE l.ops_service_id = $1 AND r.status IN ('PENDING', 'ORDERED')) AS asked`,
    [serviceId],
  );
  const name = old.supplierName || "NCC cũ";
  if (r?.paid) return `Đã chi tiền cho ${name} ở dòng này. Chuyển dòng này sang Huỷ (thêm dòng Phí huỷ nếu có) rồi thêm dòng mới cho NCC khác`;
  if (r?.asked) return `Đang đề nghị thanh toán cho ${name} ở dòng này. Rút đề nghị trước, hoặc huỷ dòng này rồi thêm dòng mới`;
  return undefined;
}
