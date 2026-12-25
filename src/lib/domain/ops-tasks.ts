import { diffDays } from "./dates";
import type { SupplierDeadline } from "./ops";
import type { Booking, ISODate, OpsService } from "./types";

/** Việc cần làm của điều hành ở trang chủ — mỗi tour mỗi loại việc 1 dòng, gấp nhất lên đầu. */
export type OpsTaskKind = "HOLD" | "DEPOSIT" | "PENDING_ACTION" | "DECLINED" | "UNCONFIRMED" | "TODO" | "GUIDE" | "COMPLETE";
export const OPS_TASK_LABEL: Record<OpsTaskKind, string> = {
  HOLD: "Hết giữ chỗ", DEPOSIT: "Hạn trả NCC", PENDING_ACTION: "Cần đổi / huỷ", DECLINED: "NCC từ chối", UNCONFIRMED: "Chưa xác nhận", TODO: "Việc còn lại", GUIDE: "Quyết toán guide", COMPLETE: "Chưa hoàn tất",
};
export interface OpsTask {
  kind: OpsTaskKind;
  bookingId: string;
  customerName: string;
  bookingNo: string;
  detail: string;
  /** Mốc của việc: hạn NCC, hoặc ngày đến / ngày về của tour */
  date: ISODate;
  /** Số ngày tới mốc (âm = đã qua) */
  left: number;
  /** Mở thẳng chỗ xử lý (trống = Phiếu điều tour) */
  href?: string;
}

type B = Pick<Booking, "id" | "customerName" | "bookingNo" | "startDate" | "endDate" | "opsStatus" | "status" | "opsTodo">;

export function opsTasks(tours: { booking: B; services: OpsService[]; deadlines: SupplierDeadline[]; /** Tiền từng guide chưa quyết toán (+ còn giữ, − công ty nợ) */ guides?: { id: string; name: string; amount: number }[] }[], today: ISODate): OpsTask[] {
  const out: OpsTask[] = [];
  for (const { booking: b, services, deadlines, guides = [] } of tours) {
    const add = (kind: OpsTaskKind, date: ISODate, detail: string, href?: string) =>
      out.push({ kind, bookingId: b.id, customerName: b.customerName, bookingNo: b.bookingNo, detail, date, left: diffDays(today, date), ...(href ? { href } : {}) });
    // Tour đã về (kể cả đã hoàn tất) hoặc đã huỷ mà guide chưa trả lại tiền / công ty chưa chi bù
    if (guides.length && (b.endDate <= today || b.status === "CANCELLED"))
      add("GUIDE", b.endDate, guides.map((g) => `${g.name} · ${g.amount > 0 ? "còn giữ" : "công ty nợ"} ${Math.round(Math.abs(g.amount)).toLocaleString("vi-VN")}đ`).join(", "), guides.length === 1 ? `/bookings/${b.id}/costs/guide/${guides[0].id}` : `/bookings/${b.id}/costs`);
    if (b.status === "CANCELLED" || b.opsStatus !== "IN_PROGRESS") continue;
    const list = (xs: string[]) => [...new Set(xs)].slice(0, 3).join(", ") + (new Set(xs).size > 3 ? ` +${new Set(xs).size - 3}` : "");
    for (const kind of ["HOLD", "DEPOSIT"] as const) {
      const xs = deadlines.filter((x) => x.kind === kind && diffDays(today, x.date) <= 3);
      if (xs.length) add(kind, xs[0].date, list(xs.map((x) => x.label)));
    }
    const live = services.filter((s) => s.status !== "CANCELLED");
    const act = live.filter((s) => s.pendingAction);
    if (act.length) add("PENDING_ACTION", b.startDate, list(act.map((s) => s.description)));
    const no = live.filter((s) => s.status === "DECLINED" && !s.pendingAction);
    if (no.length) add("DECLINED", b.startDate, list(no.map((s) => s.description)));
    if (b.endDate <= today) { add("COMPLETE", b.endDate, "Tour đã về"); continue; }
    const wait = live.filter((s) => s.status !== "BOOKED" && s.status !== "DECLINED");
    if (wait.length && diffDays(today, b.startDate) <= 7) add("UNCONFIRMED", b.startDate, `${wait.length} dịch vụ: ${list(wait.map((s) => s.description))}`);
    if (b.opsTodo?.trim()) add("TODO", b.startDate, b.opsTodo.trim());
  }
  // Tour đã về chỉ còn thủ tục → xuống cuối; còn lại theo mốc gần nhất
  return out.sort((a, b) => Number(a.kind === "COMPLETE") - Number(b.kind === "COMPLETE") || a.date.localeCompare(b.date));
}
