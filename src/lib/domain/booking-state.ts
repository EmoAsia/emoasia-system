import { addDays } from "./dates";
import type { BookingFinance } from "./finance";
import type { Booking, CancelReason, ISODate, OpsService } from "./types";

// Vòng đời booking: trong DB chỉ có ACTIVE | CANCELLED (db/0166), thao tác tay duy nhất là Huỷ / Khôi phục.
// Các chặng khác suy ra: cọc theo tiền, điều hành theo opsStatus, đang đi / đã về theo ngày.

/** Tình trạng cọc theo tiền khách: đã xác nhận → Đã cọc; sales mới báo, Kế toán chưa xác nhận → chờ */
export type DepositState = "NONE" | "WAITING" | "PAID";
export const DEPOSIT_STATES: DepositState[] = ["NONE", "WAITING", "PAID"];
export const DEPOSIT_STATE_LABEL: Record<DepositState, string> = { NONE: "Chưa cọc", WAITING: "Cọc chờ xác nhận", PAID: "Đã cọc" };
export const depositState = (f: Pick<BookingFinance, "paid" | "awaiting">): DepositState => (f.paid > 0 ? "PAID" : f.awaiting > 0 ? "WAITING" : "NONE");

export const CANCEL_REASON_LABEL: Record<CancelReason, string> = {
  PLAN: "Khách đổi kế hoạch",
  HEALTH: "Sức khoẻ / việc gia đình",
  OTHER_AGENT: "Khách chọn công ty khác",
  PRICE: "Giá / ngân sách",
  VISA_FLIGHT: "Visa / chuyến bay",
  FORCE_MAJEURE: "Thiên tai / dịch bệnh",
  NO_PAYMENT: "Khách không thanh toán",
  NO_SERVICE: "Không đặt được dịch vụ",
  MISTAKE: "Nhập nhầm / trùng",
  OTHER: "Khác",
};

/** Ngày, số khách, giá bán: khoá với mọi vai trò khi số liệu đã chốt (hoàn tất) hoặc booking đã huỷ */
export const SALE_FIELDS = ["startDate", "endDate", "adults", "children", "infants", "landTourVN", "landTourIntl", "airfare", "currency", "fxRate", "closedAt"] as const;
export function saleLock(b: Pick<Booking, "status" | "opsStatus">): string | undefined {
  if (b.opsStatus === "COMPLETED") return "Tour đã hoàn tất — mở lại tour trước khi sửa";
  if (b.status === "CANCELLED") return "Booking đã huỷ — khôi phục trước khi sửa";
  return undefined;
}

/**
 * Huỷ booking thì từng dịch vụ đi đâu: `drop` = chưa đụng tới NCC, huỷ luôn; `ask` = đã gửi / giữ / đặt hoặc có tiền,
 * điều hành phải huỷ với NCC (Cần huỷ + phí huỷ). Chưa gửi điều hành thì chưa ai đặt gì → huỷ hết.
 */
export function cancelPlan<S extends Pick<OpsService, "id" | "status" | "category" | "selfBooked">>(services: S[], sent: boolean, hasMoney: (id: string) => boolean): { drop: S[]; ask: S[] } {
  const live = services.filter((s) => s.status !== "CANCELLED" && s.category !== "CANCELLATION");
  const untouched = (s: S) => !sent || ((s.selfBooked || s.status === "PENDING" || s.status === "DECLINED") && !hasMoney(s.id));
  return { drop: live.filter(untouched), ask: live.filter((s) => !untouched(s)) };
}

export const CUTOFF_DAYS = 7;
/** Hạn chốt dịch vụ mặc định: N ngày trước ngày đến; booking chốt sát ngày thì từ hôm nay (không vừa tạo đã báo quá hạn). Tour đã qua thì thôi */
export const defaultCutOff = (startDate: ISODate, today: ISODate, days = CUTOFF_DAYS): ISODate | undefined => {
  if (startDate < today) return undefined;
  const d = addDays(startDate, -days);
  return d < today ? today : d;
};

export const CLOSED_AT_BACK_DAYS = 7;
/** Ngày chốt quyết định tháng tính KPI: không ghi trước cho tương lai; sales chỉ lùi vài ngày (quên nhập), quản lý lùi tự do */
export function closedAtError(v: ISODate, today: ISODate, free: boolean): string | undefined {
  if (v > today) return "Ngày chốt không sau hôm nay";
  if (!free && v < addDays(today, -CLOSED_AT_BACK_DAYS)) return `Sales chỉ lùi được ${CLOSED_AT_BACK_DAYS} ngày — nhờ Quản lý nhập`;
  return undefined;
}

/** Tỷ giá booking lệch quá 5% tỷ giá công ty: tự đẩy giá bán quy VND, lợi nhuận và hoa hồng lên / xuống → cảnh báo */
export function fxDriftText(fx: number | undefined, companyRate: number): string | undefined {
  if (!fx || !companyRate) return undefined;
  const d = (fx / companyRate - 1) * 100;
  return Math.abs(d) > 5 ? `Tỷ giá ${d > 0 ? "cao" : "thấp"} hơn tỷ giá công ty ${Math.round(Math.abs(d))}% (${companyRate.toLocaleString("vi-VN")})` : undefined;
}
