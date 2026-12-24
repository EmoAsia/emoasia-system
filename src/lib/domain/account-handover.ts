import type { Booking, ISODate, Lead } from "./types";
import { isOpenRequest } from "./request-list";

/** Tài khoản đã nhường email (hoặc tạo tạm khi import): email không có thật, không ai đăng nhập được */
export const RETIRED_DOMAIN = "emoasiatravel.invalid";
export const isRetiredEmail = (email: string) => email.toLowerCase().endsWith(".invalid");

const ascii = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");

/** Mã cho người cũ theo thói quen trong sheet: mã + tên đệm + tên — sales_4 + "Trần Thị Bích Thảo" → sales_4_BichThao */
export function retiredCode(salesCode: string | undefined, name: string): string {
  if (!salesCode) return "";
  const words = ascii(name).replace(/\(.*?\)/g, " ").split(/[^A-Za-z0-9]+/).filter(Boolean).slice(-2);
  return [salesCode, words.map((w) => w[0].toUpperCase() + w.slice(1)).join("")].filter(Boolean).join("_");
}

/** Email thay thế cho tài khoản cũ, không trùng `taken` (chữ thường) */
export function retiredEmail(code: string, oldEmail: string, taken: Set<string>): string {
  const base = ascii(code || `${oldEmail.split("@")[0]}.cu`).toLowerCase().replace(/[^a-z0-9._-]+/g, "_");
  let email = `${base}@${RETIRED_DOMAIN}`;
  for (let i = 2; taken.has(email); i++) email = `${base}.${i}@${RETIRED_DOMAIN}`;
  return email;
}

/** Việc còn dở của người giữ email cũ */
export function seatWork(userId: string, d: { requests: Lead[]; bookings: Booking[] }, today: ISODate) {
  const live = d.bookings.filter((b) => b.status !== "CANCELLED" && b.opsStatus !== "COMPLETED");
  return {
    requests: d.requests.filter((r) => r.salesId === userId && !r.bookingId && isOpenRequest(r)).length,
    sales: live.filter((b) => b.salesId === userId && b.endDate >= today).length,
    ops: live.filter((b) => b.opsOwnerId === userId).length,
  };
}
