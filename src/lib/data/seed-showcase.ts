/**
 * Bổ sung dữ liệu GIẢ để trình diễn các tính năng D3–O3 trên bản demo:
 * - D4: 1 báo giá khách đã xác nhận qua link → booking + phiếu điều tour sinh từ báo giá (có so vốn)
 * - O1: yêu cầu gửi NCC (link /s/…) ở nhiều trạng thái: đã gửi, NCC đã xem, giữ chỗ, đã xác nhận
 * - O2: tour khởi hành ngày mai, 1 guide bị xếp trùng lịch, thông báo đổi booking
 * - O3: xác nhận cuối + link voucher / phiếu guide, hoá đơn NCC, 1 đợt trả NCC gộp
 * Ngày đều tương đối so với hôm nay để bản demo luôn "đang diễn ra".
 */
import { buildTourCode, salesTag } from "../domain/code";
import { addDays } from "../domain/dates";
import { bookingPricesFromQuote, quoteTotals, type Quote } from "../domain/quote";
import type { Booking, OpsService, ServiceStatus } from "../domain/types";
import type { DB } from "./seed";
import { demoItinerary } from "./seed-quotes";

export interface SeedNotification {
  id: string;
  userId: string;
  actorId?: string;
  kind: "QUOTE_VIEWED" | "QUOTE_CONFIRMED" | "SUPPLIER_REPLY" | "BOOKING_CHANGED";
  requestId?: string;
  bookingId?: string;
  quoteId?: string;
  text?: string;
  createdAt: string;
}

/** Token cố định cho link demo (24 ký tự a-zA-Z2-9) — chỉ dữ liệu giả */
export const DEMO_TOKENS = {
  confirmedTrip: "DemoConfirmedTripAbcd234",
  voucher: "DemoVoucherLinkAbcdef234",
  guide: "DemoGuideSheetAbcdefg234",
  supplier: (i: number) => `DemoSupplier${"ABCDEFGHJKLMNPQR"[i % 16]}xyzwvutsr23`,
};

const at = (d: string, hm = "09:00") => `${d}T${hm}:00.000Z`;

export function seedShowcase(db: DB, id: (p: string) => string, today: string): SeedNotification[] {
  const notes: SeedNotification[] = [];
  const live = db.bookings.filter((b) => b.status !== "CANCELLED");
  const byStart = (off: number) => live.find((b) => b.startDate === addDays(today, off));

  /* ---------- D4: báo giá khách xác nhận → booking ---------- */
  const b = byStart(18);
  const lead = b && db.requests.find((r) => r.id === b.requestId);
  if (b && lead) {
    const pax = b.adults + b.children;
    const { head, days, lines } = demoItinerary(db, b.startDate, pax);
    const qid = id("quo");
    const sent = addDays(today, -6);
    const t = quoteTotals(head, lines);
    const q: Quote = {
      id: qid, requestId: lead.id, revision: 1, status: "ACCEPTED", title: "4D Hanoi – Ninh Binh – Lan Ha Bay", startDate: b.startDate, ...head,
      totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd,
      sentAt: at(sent), createdById: b.salesId, createdAt: at(addDays(sent, -1)), updatedAt: at(addDays(today, -4)),
      introEn: "Thank you for choosing EmoAsia Travel. Here is the itinerary we discussed — please confirm below when you are happy with it.",
      shareToken: DEMO_TOKENS.confirmedTrip, validUntil: addDays(today, 10),
      viewCount: 6, firstViewedAt: at(addDays(sent, 0), "14:05"), lastViewedAt: at(addDays(today, -4), "08:30"),
      customerConfirmedAt: at(addDays(today, -4), "08:32"), customerConfirmName: b.customerName.replace(/^M[rs]+\. /, ""),
      customerConfirmNote: "Looks great! One of us is vegetarian, please arrange meals accordingly.",
    };
    db.quotes.push(q);
    db.quoteDays.push(...days.map((d) => ({ ...d, id: id("qd"), quoteId: qid })));
    const qLines = lines.map((l) => ({ ...l, id: id("ql"), quoteId: qid }));
    db.quoteLines.push(...qLines);

    // Booking lấy giá + ngày từ báo giá
    const p = bookingPricesFromQuote(head, qLines);
    Object.assign(b, {
      acceptedQuoteId: qid, landTourVN: p.landTourVN, landTourIntl: p.landTourIntl, airfare: p.airfare,
      endDate: addDays(b.startDate, days.length - 1), note: "Hanoi - Ninh Binh - Lan Ha Bay (khách xác nhận qua link)", dietary: "1 khách ăn chay",
    } satisfies Partial<Booking>);
    lead.customerNotes = "Hanoi - Ninh Binh - Lan Ha Bay";

    // Phiếu điều tour sinh từ dòng báo giá; vài dòng giá thực tế lệch so với báo giá (so vốn)
    db.services = db.services.filter((s) => s.bookingId !== b.id);
    db.supplierPayments = db.supplierPayments.filter((sp) => db.services.some((s) => s.id === sp.opsServiceId));
    const status: ServiceStatus[] = ["BOOKED", "BOOKED", "BOOKED", "REQUESTED", "ON_HOLD", "PENDING", "BOOKED", "BOOKED"];
    qLines.forEach((l, k) => {
      const prod = db.products.find((x) => x.id === l.productId);
      const sup = db.suppliers.find((x) => x.id === prod?.supplierId);
      const drift = k === 0 ? 1.15 : k === 4 ? 1.08 : 1;
      db.services.push({
        id: id("svc"), bookingId: b.id, quoteLineId: l.id, category: l.category, region: "Hà Nội", supplierName: sup?.name ?? prod?.name,
        description: l.name, date: addDays(b.startDate, Math.max(0, (l.dayNo ?? 1) - 1)),
        checkOut: l.unit === "ROOM_NIGHT" ? addDays(b.startDate, Math.max(0, (l.dayNo ?? 1) - 1) + l.times) : undefined,
        unitPrice: Math.round((l.unitCost * drift) / 1000) * 1000, quantity: l.quantity * l.times, status: status[k] ?? "PENDING",
      } as OpsService);
    });
    notes.push({ id: id("ntf"), userId: b.salesId, kind: "QUOTE_CONFIRMED", requestId: lead.id, bookingId: b.id, quoteId: qid, createdAt: q.customerConfirmedAt! });
  }

  /* ---------- D3: thông báo khách vừa mở link chương trình ---------- */
  const viewed = db.quotes.find((x) => x.shareToken && x.status === "SENT");
  const vr = viewed && db.requests.find((r) => r.id === viewed.requestId);
  if (viewed && vr?.salesId) notes.push({ id: id("ntf"), userId: vr.salesId, kind: "QUOTE_VIEWED", requestId: vr.id, quoteId: viewed.id, createdAt: viewed.lastViewedAt ?? at(today) });

  /* ---------- O2: tour khởi hành ngày mai + trùng lịch guide + báo thay đổi ---------- */
  const tomorrow = byStart(1) ?? byStart(4);
  if (tomorrow && tomorrow.startDate !== addDays(today, 1)) {
    const len = Math.round((Date.parse(tomorrow.endDate) - Date.parse(tomorrow.startDate)) / 86_400_000);
    const shift = (d?: string) => (d ? addDays(d, -3) : d);
    tomorrow.startDate = addDays(today, 1);
    tomorrow.endDate = addDays(tomorrow.startDate, len);
    for (const s of db.services.filter((x) => x.bookingId === tomorrow.id)) Object.assign(s, { date: shift(s.date), checkOut: shift(s.checkOut), holdUntil: shift(s.holdUntil) });
    for (const a of db.assignments.filter((x) => x.bookingId === tomorrow.id)) Object.assign(a, { dateFrom: tomorrow.startDate, dateTo: tomorrow.endDate });
    // Code tour theo ngày đi mới
    const su = db.users.find((u) => u.id === tomorrow.salesId);
    const old = tomorrow.code;
    tomorrow.code = buildTourCode({ start: tomorrow.startDate, tag: su ? salesTag(su) : "S", name: tomorrow.customerName, days: len + 1, pax: tomorrow.adults + tomorrow.children });
    for (const r of db.requests.filter((x) => x.code === old)) r.code = tomorrow.code;
    const oldRef = old.split("-").slice(0, 3).join("-");
    const newRef = tomorrow.code.split("-").slice(0, 3).join("-");
    for (const sv of db.services.filter((x) => x.bookingId === tomorrow.id && x.bookingRef === oldRef)) sv.bookingRef = newRef;
  }
  const running = byStart(0);
  if (tomorrow && running) {
    // Guide đầu tiên đang dẫn tour hôm nay cũng được xếp cho tour ngày mai → cảnh báo trùng lịch
    const g = db.assignments.find((a) => a.bookingId === running.id && db.resources.find((r) => r.id === a.resourceId)?.kind === "GUIDE");
    if (g && !db.assignments.some((a) => a.bookingId === tomorrow.id && a.resourceId === g.resourceId)) {
      db.assignments.push({ id: id("asg"), resourceId: g.resourceId, bookingId: tomorrow.id, dateFrom: tomorrow.startDate, dateTo: addDays(tomorrow.startDate, 1), note: "Tạm xếp — cần đổi guide" });
    }
  }
  if (tomorrow) {
    tomorrow.otherNotes = "Khách đổi giờ bay: hạ cánh 14:30 thay vì 10:00 — báo lại xe đón";
    notes.push({ id: id("ntf"), userId: "u_om", actorId: tomorrow.salesId, kind: "BOOKING_CHANGED", bookingId: tomorrow.id, text: `${tomorrow.code}: đổi giờ đón sân bay sang 14:30`, createdAt: at(today, "02:10") });
  }

  /* ---------- O3: xác nhận cuối, voucher / phiếu guide, hoá đơn, trả NCC gộp ---------- */
  for (const bk of live.filter((x) => x.opsStatus === "COMPLETED" && x.startDate >= today && x.startDate <= addDays(today, 7))) {
    bk.finalConfirmationAt = at(addDays(bk.startDate, -3));
  }
  const showcaseTrip = tomorrow ?? running;
  if (showcaseTrip) {
    Object.assign(showcaseTrip, { voucherToken: DEMO_TOKENS.voucher, guideToken: DEMO_TOKENS.guide });
    // Tour ngày mai: chốt đủ dịch vụ, có xác nhận cuối để in voucher
    for (const s of db.services.filter((x) => x.bookingId === showcaseTrip.id && x.status !== "BOOKED")) Object.assign(s, { status: "BOOKED", confirmedAt: at(addDays(today, -1)) });
    showcaseTrip.opsStatus = "COMPLETED";
    showcaseTrip.opsCompletedAt ??= addDays(today, -1);
    showcaseTrip.opsCompletedById ??= "u_om";
    showcaseTrip.finalConfirmationAt = at(addDays(today, -1));
  }

  /* ---------- O1: yêu cầu gửi NCC ---------- */
  let n = 0;
  for (const bk of live) {
    const open = db.services.filter((s) => s.bookingId === bk.id && (s.status === "REQUESTED" || s.status === "ON_HOLD"));
    const groups = new Map<string, OpsService[]>();
    for (const s of open) groups.set(s.supplierName ?? "NCC", [...(groups.get(s.supplierName ?? "NCC") ?? []), s]);
    for (const [name, svcs] of groups) {
      const created = addDays(today, -2 - (n % 3));
      const hold = svcs.some((s) => s.status === "ON_HOLD");
      const rid = id("sreq");
      db.supplierRequests.push({
        id: rid, bookingId: bk.id, supplierName: name, token: DEMO_TOKENS.supplier(n), channel: n % 2 ? "Zalo" : "Email",
        message: `Kính gửi ${name},\nEmoAsia Travel xin đặt dịch vụ cho đoàn ${bk.code} (${bk.adults + bk.children} khách):\n${svcs.map((s, i) => `${i + 1}. ${s.description} · ${s.date ?? ""} · SL ${s.quantity}`).join("\n")}\nVui lòng xác nhận qua link. Cảm ơn!`,
        createdById: "u_om", createdAt: at(created),
        viewedAt: n % 3 !== 2 ? at(created, "10:30") : undefined, respondedAt: hold ? at(addDays(created, 1), "08:15") : undefined,
      });
      for (const s of svcs) {
        Object.assign(s, { supplierRequestId: rid, requestedAt: at(created) });
        if (s.status === "ON_HOLD") Object.assign(s, { holdUntil: s.holdUntil ?? addDays(today, 2), supplierNote: "Giữ chỗ tới hạn, vui lòng cọc 30% để xác nhận" });
      }
      if (hold) notes.push({ id: id("ntf"), userId: "u_om", kind: "SUPPLIER_REPLY", bookingId: bk.id, text: `${name} giữ chỗ cho ${bk.code}`, createdAt: at(addDays(created, 1), "08:15") });
      n++;
    }
  }

  // Hoá đơn NCC: tour đã xong → dịch vụ đã nhận hoá đơn; một nửa chưa trả để trang "Trả NCC" có việc
  let inv = 0;
  for (const bk of live.filter((x) => x.endDate < today)) {
    for (const s of db.services.filter((x) => x.bookingId === bk.id && x.category !== "OTHER")) {
      inv++;
      if (inv % 3 !== 0) Object.assign(s, { invoiceNo: `HD-${String(1000 + inv)}`, invoiceReceivedAt: addDays(bk.endDate, 1 + (inv % 4)) });
    }
  }
  // Đợt trả gộp: các khoản đã trả cho "Xe Minh Phát" trong 1 lần chuyển khoản
  const batch = id("batch");
  const batchDate = addDays(today, -5);
  for (const p of db.supplierPayments) {
    const s = db.services.find((x) => x.id === p.opsServiceId);
    p.method ??= "Chuyển khoản";
    if (s?.supplierName === "Xe Minh Phát") Object.assign(p, { batchId: batch, date: batchDate, createdById: "u_om" });
  }

  return notes;
}
