import { diffQuoteVsSent, formItemFromService } from "@/lib/domain/booking-form";
import type { City } from "@/lib/domain/city";
import type { Quote } from "@/lib/domain/quote";
import type { Booking } from "@/lib/domain/types";
import { loadBookingForm } from "./booking-form";
import { opsServicesForQuote } from "./quote-copy";
import type { DB } from "./repo";

/** Tính giá của booking: thay đổi so với bản Booking form đã gửi điều hành (mockup "Booking · Tính giá") */
export interface OpsChanges {
  /** Bản đã gửi gần nhất (chưa gửi → trống) */
  version?: number;
  sentAt?: string;
  counts?: { added: number; changed: number; removed: number };
  /** Theo thứ tự dòng (sort) của báo giá: dòng mới / đổi so với bản đã gửi */
  lineKinds: Record<number, "NEW" | "CHANGED">;
  /** Dòng đã gửi nay không còn — điều hành cần huỷ */
  removed: string[];
}

export async function opsChangesForQuote(d: DB, q: Quote, b: Booking, cities: City[]): Promise<OpsChanges> {
  const { versions } = await loadBookingForm(b.id);
  const last = versions.at(-1);
  const lines = d.quoteLines.filter((x) => x.quoteId === q.id).sort((a, z) => (a.sort ?? 0) - (z.sort ?? 0));
  const services = q.pricingMode === "MANUAL" ? [] : opsServicesForQuote(d, q, lines, b.startDate, b.adults + b.children, cities);
  const incoming = services.map((s) => { const { sort: _s, ...x } = formItemFromService(s, 0); return x; });
  const diff = diffQuoteVsSent(last?.items, incoming);
  const idx = new Map(lines.map((l, i) => [l.id, i]));
  const lineKinds: Record<number, "NEW" | "CHANGED"> = {};
  diff?.kinds.forEach((k, i) => {
    if (k === "SAME") return;
    const li = services[i].quoteLineId ? idx.get(services[i].quoteLineId!) : undefined;
    if (li !== undefined && lineKinds[li] !== "NEW") lineKinds[li] = k;
  });
  return { version: last?.version, sentAt: last?.sentAt, counts: diff?.counts, lineKinds, removed: diff?.removed.map((x) => x.description) ?? [] };
}
