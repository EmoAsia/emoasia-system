"use server";

import { allBookingViews, db } from "@/lib/data/repo";
import { fundOptionsOf } from "@/lib/data/funds";
import { hasChatChannels } from "@/lib/integrations/leads";
import { tourOptions } from "@/lib/data/tours";
import { todayISO } from "@/lib/domain/dates";
import { can, canRecordPayment, isSalesTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { PickBooking } from "@/app/(app)/cash/cash-client";

/** Dữ liệu cho "Ghi tiền khách về" mở từ thanh trên: booking người dùng được ghi tiền, còn phải thu lên đầu */
export async function quickPayContext() {
  const user = await requireUser();
  const d = await db();
  const today = todayISO();
  const recv = new Map((await allBookingViews(today)).map((v) => [v.booking.id, Math.max(0, v.finance.receivable)]));
  const bookings: PickBooking[] = d.bookings
    .filter((b) => b.status !== "CANCELLED" && canRecordPayment(user, b))
    .map((b) => ({
      id: b.id, no: b.bookingNo, code: b.code ?? undefined, customer: b.customerName, start: b.startDate, receivable: recv.get(b.id) ?? 0,
      fxRate: b.currency === "USD" ? b.fxRate : undefined,
      invoices: d.customerInvoices.filter((i) => i.bookingId === b.id && i.status !== "VOID").map((i) => ({ id: i.id, label: `${i.invoiceNo}${i.title ? ` · ${i.title}` : ""}${i.billTo?.name ? ` · ${i.billTo.name}` : ""}` })),
    }))
    .sort((a, b) => Number(b.receivable > 0) - Number(a.receivable > 0) || a.start.localeCompare(b.start));
  return { bookings, methods: d.settings.paymentMethods, usdRate: d.settings.usdRate, today, funds: fundOptionsOf(d) };
}

/** Dữ liệu cho "Request mới" mở từ thanh trên (như trang Requests) */
export async function quickRequestContext() {
  const user = await requireUser();
  if (!can(user, "request.create")) return null;
  const d = await db();
  return {
    hasChat: await hasChatChannels(),
    canAssign: can(user, "request.assign"),
    sales: d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode })),
    me: { id: user.id, tag: user.codeTag, salesCode: user.salesCode },
    sources: d.settings.requestSources,
    today: todayISO(),
    tours: await tourOptions(),
  };
}
