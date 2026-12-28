import { holdLate, isHolding } from "./booking-state";
import { addDays, diffDays, fmtDate, vnDay } from "./dates";
import { nightGaps, type SupplierDeadline } from "./ops";
import { birthdayText, tripBirthdays } from "./birthday";
import type { Booking, ISODate, OpsService, Traveller } from "./types";

/** Việc cần làm của điều hành ở trang chủ — mỗi tour mỗi loại việc 1 dòng, gấp nhất lên đầu. */
export type OpsTaskKind = "RELEASE" | "HOLD" | "DEPOSIT" | "PENDING_ACTION" | "CANCEL" | "DECLINED" | "UNCONFIRMED" | "NIGHT" | "RECONFIRM" | "BIRTHDAY" | "REJECTED" | "UNSENT" | "NO_REPLY" | "TODO" | "GUIDE" | "COMPLETE";
export const OPS_TASK_LABEL: Record<OpsTaskKind, string> = {
  RELEASE: "Nhả chỗ", HOLD: "Hết giữ chỗ", DEPOSIT: "Hạn trả NCC", PENDING_ACTION: "Cần đổi / huỷ", CANCEL: "Booking huỷ", DECLINED: "NCC từ chối", UNCONFIRMED: "Chưa xác nhận", NIGHT: "Thiếu chỗ nghỉ", RECONFIRM: "Chốt lại NCC", BIRTHDAY: "Sinh nhật khách",
  REJECTED: "Kế toán từ chối", UNSENT: "Chưa gửi NCC", NO_REPLY: "NCC chưa trả lời", TODO: "Việc còn lại", GUIDE: "Quyết toán guide", COMPLETE: "Chưa hoàn tất",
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
  /** Booking đã huỷ: mốc là ngày huỷ */
  cancelled?: boolean;
}

type B = Pick<Booking, "id" | "customerName" | "bookingNo" | "startDate" | "endDate" | "opsStatus" | "status" | "opsTodo" | "cancelledAt" | "holdUntil"> & { sentToOpsAt?: ISODate };

/** Quá mấy ngày thì nhắc: dòng chưa gửi NCC (từ lúc nhận booking), NCC im lặng (từ lúc gửi yêu cầu) */
const UNSENT_DAYS = 2, NO_REPLY_DAYS = 2;
/** Còn mấy ngày tới ngày đến: mọi dịch vụ phải xác nhận xong · đủ chỗ nghỉ · gọi lại NCC chốt lịch */
const CONFIRM_DAYS = 7, NIGHT_DAYS = 14, RECONFIRM_DAYS = 3;
/** Còn mấy ngày tới sinh nhật khách thì nhắc chuẩn bị */
const BIRTHDAY_DAYS = 5;
const RECONFIRM: readonly string[] = ["HOTEL", "TRANSPORT", "GUIDE"];
/** Việc gấp lên đầu, việc theo dõi sau, thủ tục sau tour xuống cuối; cùng hạng thì theo mốc gần nhất */
const rank = (t: OpsTask) => (t.kind === "COMPLETE" || t.kind === "GUIDE" ? 2 : t.kind === "UNSENT" || t.kind === "NO_REPLY" || t.kind === "TODO" ? 1 : 0);

export function opsTasks(tours: { booking: B; services: OpsService[]; deadlines: SupplierDeadline[]; /** Tiền từng guide chưa quyết toán (+ còn giữ, − công ty nợ) */ guides?: { id: string; name: string; amount: number }[]; /** Đề nghị thanh toán Kế toán từ chối, chưa gửi lại */ rejected?: string[]; /** Khách báo đã trả, chờ Kế toán xác nhận */ awaiting?: boolean; /** Khách của tour: nhắc sinh nhật rơi vào ngày tour */ travellers?: Pick<Traveller, "id" | "name" | "dob" | "birthdayDone">[] }[], today: ISODate): OpsTask[] {
  const out: OpsTask[] = [];
  for (const { booking: b, services, deadlines, guides = [], rejected = [], awaiting, travellers = [] } of tours) {
    const add = (kind: OpsTaskKind, date: ISODate, detail: string, href?: string) =>
      out.push({ kind, bookingId: b.id, customerName: b.customerName, bookingNo: b.bookingNo, detail, date, left: diffDays(today, date), ...(href ? { href } : {}), ...(b.status === "CANCELLED" ? { cancelled: true } : {}) });
    // Tour đã về (kể cả đã hoàn tất) hoặc đã huỷ mà guide chưa trả lại tiền / công ty chưa chi bù
    if (guides.length && (b.endDate <= today || b.status === "CANCELLED"))
      add("GUIDE", b.endDate, guides.map((g) => `${g.name} · ${g.amount > 0 ? "còn giữ" : "công ty nợ"} ${Math.round(Math.abs(g.amount)).toLocaleString("vi-VN")}đ`).join(", "), guides.length === 1 ? `/bookings/${b.id}/costs/guide/${guides[0].id}` : `/bookings/${b.id}/costs`);
    if (b.opsStatus !== "IN_PROGRESS") continue;
    const list = (xs: string[]) => [...new Set(xs)].slice(0, 3).join(", ") + (new Set(xs).size > 3 ? ` +${new Set(xs).size - 3}` : "");
    // Booking huỷ: chỉ còn việc huỷ với NCC (gấp — càng muộn phí huỷ càng cao), xong thì hoàn tất để khoá số
    if (b.status === "CANCELLED") {
      const left = services.filter((s) => s.pendingAction === "CANCEL" && s.status !== "CANCELLED");
      if (left.length) add("CANCEL", b.cancelledAt ?? today, `Huỷ với NCC: ${list(left.map((s) => s.description))}`);
      else add("COMPLETE", b.cancelledAt ?? b.endDate, "Đã huỷ xong với NCC");
      continue;
    }
    const live = services.filter((s) => s.status !== "CANCELLED");
    // Booking hết hạn giữ mà sales chưa chốt / gia hạn: giữ tiếp là chịu phí của NCC. Gồm luôn các hạn giữ của từng NCC
    const kept = isHolding(b) && holdLate(b.holdUntil!, today) && !awaiting ? live.filter((s) => !s.selfBooked && ["REQUESTED", "ON_HOLD", "WAITLIST", "BOOKED"].includes(s.status)) : [];
    if (kept.length) add("RELEASE", b.holdUntil!, `Khách chưa chốt, hỏi sales rồi nhả: ${list(kept.map((s) => s.supplierName || s.description))}`);
    for (const kind of kept.length ? (["DEPOSIT"] as const) : (["HOLD", "DEPOSIT"] as const)) {
      const xs = deadlines.filter((x) => x.kind === kind && diffDays(today, x.date) <= 3);
      if (xs.length) add(kind, xs[0].date, list(xs.map((x) => x.label)));
    }
    const act = live.filter((s) => s.pendingAction);
    if (act.length) add("PENDING_ACTION", b.startDate, list(act.map((s) => s.description)));
    const no = live.filter((s) => s.status === "DECLINED" && !s.pendingAction);
    if (no.length) add("DECLINED", b.startDate, list(no.map((s) => s.description)));
    if (rejected.length) add("REJECTED", today, list(rejected));
    if (b.endDate < today) { if (!isHolding(b)) add("COMPLETE", b.endDate, "Tour đã về"); continue; }
    const wait = live.filter((s) => s.status !== "BOOKED" && s.status !== "DECLINED" && !s.selfBooked && !s.pendingAction);
    const left = diffDays(today, b.startDate);
    if (left <= CONFIRM_DAYS) {
      if (wait.length) add("UNCONFIRMED", b.startDate, `${wait.length} dịch vụ: ${list(wait.map((s) => s.description))}`);
    } else {
      const since = b.sentToOpsAt ? addDays(b.sentToOpsAt, UNSENT_DAYS) : undefined;
      const unsent = wait.filter((s) => s.status === "PENDING");
      if (unsent.length && since && since <= today) add("UNSENT", since, `${unsent.length} dịch vụ: ${list(unsent.map((s) => s.description))}`);
      const quiet = wait.filter((s) => (s.status === "REQUESTED" || s.status === "WAITLIST") && s.requestedAt && addDays(vnDay(s.requestedAt), NO_REPLY_DAYS) <= today);
      if (quiet.length) add("NO_REPLY", addDays(quiet.map((s) => vnDay(s.requestedAt!)).sort()[0], NO_REPLY_DAYS), `${quiet.length} dịch vụ: ${list(quiet.map((s) => s.supplierName || s.description))}`);
    }
    const nights = left <= NIGHT_DAYS ? nightGaps(services, b).filter((d) => d >= today) : [];
    if (nights.length) add("NIGHT", nights[0], `Đêm ${list(nights.map((d) => fmtDate(d).slice(0, 5)))}`);
    const recall = left >= 0 && left <= RECONFIRM_DAYS ? live.filter((s) => s.status === "BOOKED" && !s.selfBooked && !s.pendingAction && !s.reconfirmedAt && RECONFIRM.includes(s.category)) : [];
    if (recall.length) add("RECONFIRM", b.startDate, `${recall.length} dịch vụ: ${list(recall.map((s) => s.supplierName || s.description))}`);
    const born = tripBirthdays(travellers, b).filter((x) => !x.done && x.date >= today && diffDays(today, x.date) <= BIRTHDAY_DAYS);
    if (born.length) add("BIRTHDAY", born[0].date, list(born.map(birthdayText)));
    if (b.opsTodo?.trim()) add("TODO", b.startDate, b.opsTodo.trim());
  }
  return out.sort((a, b) => rank(a) - rank(b) || a.date.localeCompare(b.date));
}
