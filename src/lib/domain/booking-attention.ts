import { addDays, diffDays, fmtDate } from "./dates";
import { serviceAmount } from "./finance";
import { checklistDue, departureChecklist, isOpenService, passportExpiring } from "./ops";
import type { DueStatus } from "./schedule";
import type { Flight } from "./flights";
import type { Booking, ISODate, OpsService, Traveller } from "./types";
import type { QuoteDay } from "./quote";
import { money } from "../format";

/** Mục cần xử lý của 1 booking — gom việc tồn của mọi vai trò, mỗi mục dẫn tới nơi xử lý */
export interface AttentionItem {
  key: string;
  /** red = quá hạn / sắp hỏng việc; amber = còn thiếu */
  tone: "red" | "amber";
  text: string;
  /** Mục của booking để mở */
  section: "services" | "ops" | "travellers" | "rooming" | "receipts" | "costs";
}

/**
 * Việc tồn của booking cho trang Tổng quan, xếp đỏ trước.
 * Trước khi gửi điều hành, các mục bàn giao (dịch vụ, danh sách khách, visa, chuyến bay, cọc) đã có ở dải "Tiếp theo" nên không lặp lại.
 * Sau khi tour kết thúc chỉ còn tiền: khách còn nợ, NCC chưa trả, guide còn giữ tạm ứng.
 */
export function bookingAttention(input: {
  booking: Pick<Booking, "adults" | "children" | "startDate" | "endDate" | "opsStatus" | "status" | "finalConfirmationAt">;
  services: OpsService[];
  travellers: Traveller[];
  flights: Pick<Flight, "direction">[];
  /** Lịch thu (scheduleStatus) */
  dues: DueStatus[];
  paid: number;
  receivable: number;
  /** Đã trả NCC theo dịch vụ */
  paidBySvc: Map<string, number>;
  guideHeld: number;
  today: ISODate;
}): AttentionItem[] {
  const { booking: b, services, travellers, flights, dues, paid, receivable, paidBySvc, guideHeld, today } = input;
  if (b.status === "CANCELLED") return [];
  const out: AttentionItem[] = [];
  const sent = b.opsStatus !== "NOT_SENT";
  const ended = today > b.endDate;
  const live = services.filter((s) => s.status !== "CANCELLED");

  // Tiền khách
  const overdue = dues.filter((x) => x.state === "OVERDUE");
  const soon = dues.filter((x) => x.state === "DUE_SOON");
  if (overdue.length) {
    const amt = overdue.reduce((t, x) => t + x.remaining, 0);
    out.push({ key: "due-overdue", tone: "red", text: `Khách quá hạn thanh toán ${money(amt)} (từ ${fmtDate(overdue[0].dueDate)})`, section: "receipts" });
  } else if (ended && receivable > 0) {
    out.push({ key: "receivable", tone: "red", text: `Tour đã kết thúc, khách còn nợ ${money(receivable)}`, section: "receipts" });
  }
  if (soon.length) out.push({ key: "due-soon", tone: "amber", text: `Đợt thu ${money(soon[0].remaining)} đến hạn ${fmtDate(soon[0].dueDate)}`, section: "receipts" });
  if (sent && paid <= 0 && !overdue.length && !ended) out.push({ key: "deposit", tone: "amber", text: "Chưa nhận cọc của khách", section: "receipts" });

  // Trả NCC: hạn cọc / thanh toán đã qua hoặc trong 3 ngày mà chưa trả đủ
  const payDue = live
    .filter((s) => s.depositDue && s.depositDue <= addDays(today, 3) && (paidBySvc.get(s.id) ?? 0) < serviceAmount(s))
    .sort((a, c) => (a.depositDue! < c.depositDue! ? -1 : 1));
  if (payDue.length) {
    const amt = payDue.reduce((t, s) => t + serviceAmount(s) - (paidBySvc.get(s.id) ?? 0), 0);
    const late = payDue[0].depositDue! < today;
    out.push({
      key: "supplier-pay",
      tone: late ? "red" : "amber",
      text: `${payDue.length === 1 ? (payDue[0].supplierName ?? payDue[0].description) : `${payDue.length} dịch vụ`}: hạn trả NCC ${fmtDate(payDue[0].depositDue!)} · ${money(amt)}`,
      section: "costs",
    });
  }
  if (ended && guideHeld > 0.5) out.push({ key: "guide", tone: "amber", text: `Guide còn giữ tạm ứng ${money(guideHeld)}`, section: "costs" });

  if (!ended) {
    // Dịch vụ (sau khi gửi điều hành)
    if (sent) {
      const declined = live.filter((s) => s.status === "DECLINED");
      if (declined.length) out.push({ key: "declined", tone: "red", text: `${declined.length} dịch vụ NCC từ chối — cần đặt chỗ khác`, section: "ops" });
      const open = live.filter((s) => isOpenService(s) && s.status !== "DECLINED");
      if (open.length) out.push({ key: "open", tone: diffDays(today, b.startDate) <= 7 ? "red" : "amber", text: `${open.length} dịch vụ chưa được NCC xác nhận`, section: "ops" });
      const holds = live.filter((s) => s.status === "ON_HOLD" && s.holdUntil && s.holdUntil <= addDays(today, 2));
      if (holds.length) out.push({ key: "hold", tone: "red", text: `Giữ chỗ hết hạn ${fmtDate(holds[0].holdUntil!)}${holds.length > 1 ? ` (${holds.length} dịch vụ)` : ` · ${holds[0].supplierName ?? holds[0].description}`}`, section: "ops" });
    }

    // Khách & giấy tờ
    if (sent) {
      const checks = departureChecklist({ booking: b, travellers, flights, services, paid, today });
      const tone = diffDays(today, b.startDate) <= 7 ? "red" : "amber";
      for (const c of checks) {
        if (c.ok) continue;
        if (c.key === "travellers") out.push({ key: c.key, tone, text: `Danh sách khách ${c.detail}`, section: "travellers" });
        if (c.key === "passports") out.push({ key: c.key, tone, text: `Thiếu số hộ chiếu (${c.detail})`, section: "travellers" });
        if (c.key === "visa") out.push({ key: c.key, tone, text: `Visa: ${c.detail}`, section: "travellers" });
        if (c.key === "flights") out.push({ key: c.key, tone, text: c.detail === "chưa có" ? "Chưa nhập chuyến bay đến / về" : `Chuyến bay: ${c.detail}`, section: "travellers" });
        if (c.key === "final" && checklistDue(b.startDate, today)) out.push({ key: c.key, tone: "amber", text: "Chưa gửi xác nhận cuối cho khách", section: "ops" });
      }
    }
    const expiring = passportExpiring(travellers, b.startDate);
    if (expiring.length) out.push({ key: "passport-expiry", tone: "red", text: `${expiring.length} hộ chiếu còn hạn dưới 6 tháng`, section: "travellers" });
    const hasHotel = live.some((s) => s.category === "HOTEL");
    const noRoom = travellers.filter((t) => !t.room?.trim()).length;
    if (sent && hasHotel && travellers.length && noRoom) out.push({ key: "rooming", tone: "amber", text: `${noRoom} khách chưa xếp phòng`, section: "rooming" });
  }

  return out.sort((a, c) => (a.tone === c.tone ? 0 : a.tone === "red" ? -1 : 1));
}

/** 1 ngày của lịch trình tóm tắt */
export interface ItineraryDay {
  dayNo: number;
  date: ISODate;
  title?: string;
  /** Khách sạn đêm đó (dịch vụ HOTEL) */
  hotels: Pick<OpsService, "id" | "supplierName" | "description" | "status">[];
  overnight?: string;
}

/** Lịch trình theo ngày: tiêu đề từ chương trình (nếu có) + khách sạn nghỉ đêm từ dịch vụ */
export function itineraryDays(input: { startDate: ISODate; endDate: ISODate; days: QuoteDay[]; services: OpsService[] }): ItineraryDay[] {
  const { startDate, endDate, days, services } = input;
  const n = Math.max(1, diffDays(startDate, endDate) + 1);
  const hotels = services.filter((s) => s.category === "HOTEL" && s.status !== "CANCELLED" && s.date);
  return Array.from({ length: n }, (_, i) => {
    const date = addDays(startDate, i);
    const qd = days.find((x) => x.dayNo === i + 1);
    return {
      dayNo: i + 1,
      date,
      title: qd?.title || qd?.route || undefined,
      overnight: qd?.overnight || undefined,
      hotels: hotels.filter((s) => s.date! <= date && date < (s.checkOut ?? addDays(s.date!, 1))),
    };
  });
}
