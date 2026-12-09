import "server-only";
import type { Booking } from "../domain/types";
import { bankUnverified } from "../domain/supplier-alerts";
import { db } from "./repo";
import { supplierExtras } from "./suppliers";
import { sendNotice } from "./trip-notify";
import type { Query } from "./sql";

/** NCC (trong danh sách) mà TK trả tiền chưa xác minh / chưa có — D22 GĐ4 chặn mềm */
export async function unverifiedBankSuppliers(supplierIds: (string | undefined)[]): Promise<string[]> {
  const ex = await supplierExtras();
  return [...new Set(supplierIds.filter((x): x is string => !!x))].filter((id) => bankUnverified(ex.banksOf.get(id) ?? []));
}

/** Báo kế toán (đang hoạt động) khi vẫn ghi trả vào TK chưa xác minh */
export async function notifyUnverifiedPay(q: Query, b: Booking, actorId: string, supplierNames: string[], total: number) {
  const d = await db();
  const to = d.users.filter((u) => u.active && u.role === "ACCOUNTANT").map((u) => u.id);
  if (!to.length) return;
  await sendNotice(q, b, actorId, to, `Trả NCC vào TK chưa xác minh: ${supplierNames.join(", ")} · ${Math.round(total).toLocaleString("vi-VN")}đ`, "BOOKING_CHANGED");
}
