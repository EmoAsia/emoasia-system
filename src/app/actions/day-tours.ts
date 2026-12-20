"use server";

import { tourBlocksData } from "@/lib/data/tours";
import { can, canViewRequests, canViewTours } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { DayTourData } from "@/app/(app)/quotes/[id]/quote-editor";

/**
 * Tour mẫu (ngày, dịch vụ, đoạn nội dung) cho "Chèn từ tour" / "Thay bằng tour mẫu" ở màn soạn —
 * tải sau khi trang hiện thay vì gửi kèm trang (nội dung mọi tour mẫu khá nặng).
 */
export async function loadDayTours(excludeTourId?: string): Promise<DayTourData[]> {
  const user = await requireUser();
  if (!canViewTours(user) && !canViewRequests(user) && !can(user, "booking.view")) return [];
  const all = await tourBlocksData();
  return excludeTourId ? all.filter((x) => x.tour.id !== excludeTourId) : all;
}
