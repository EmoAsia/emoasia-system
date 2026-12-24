import type { PillTone } from "@/components/lean";
import type { ServiceStatus } from "@/lib/domain/types";

/** Màu tình trạng dịch vụ — dùng chung phiếu điều tour và lịch chuyến đi ở Tổng quan */
export const SVC_TONE: Record<ServiceStatus, PillTone> = { PENDING: "amber", REQUESTED: "blue", ON_HOLD: "violet", WAITLIST: "amber", BOOKED: "green", DECLINED: "red", CANCELLED: "gray" };
