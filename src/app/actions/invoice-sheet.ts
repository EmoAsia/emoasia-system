"use server";

import { invoiceEditorData } from "@/lib/data/invoice-editor";
import { getBooking } from "@/lib/data/repo";
import { canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/** Dữ liệu trình soạn invoice mở trong ngăn (docs/UX-PLAN.md 2.4) */
export async function invoiceSheetData(bookingId: string, invId: string) {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  return b && canSeeBooking(user, b) ? ((await invoiceEditorData(user, b, invId)) ?? null) : null;
}
