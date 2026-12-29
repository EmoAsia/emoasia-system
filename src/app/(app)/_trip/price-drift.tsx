import { auditFor, db, quoteParts } from "@/lib/data/repo";
import { priceDrift } from "@/lib/domain/price-drift";
import type { Booking } from "@/lib/domain/types";
import { quotesEnabled } from "@/lib/features";
import { moneyCur } from "@/lib/format";
import { bookingToVnd, pricesInBooking } from "@/lib/domain/finance";
import { isSmallRest } from "@/lib/domain/schedule";
import { quoteForBooking } from "@/lib/quote-booking";
import { can, canEditBookingQuotes, canViewBookingQuotes } from "@/lib/rbac";
import { currentUser } from "@/lib/session";
import { bookingQuoteUrl } from "@/lib/trip-nav";
import { PriceDriftActions } from "./price-drift-actions";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";

/** Giá bán booking khác giá của RV chính → 1 dòng cảnh báo + Cập nhật / Giữ (Tổng quan booking, Invoice) */
export async function PriceDriftBanner({ b }: { b: Booking }) {
  const user = await currentUser();
  const d = await db();
  if (!user || !quotesEnabled(d.settings) || !b.acceptedQuoteId || b.partnerSell || b.status === "CANCELLED" || b.opsStatus === "COMPLETED") return null;
  const q = d.quotes.find((x) => x.id === b.acceptedQuoteId);
  if (!q) return null;
  const { quoteDays, quoteLines } = await quoteParts([q.id]);
  const p = quoteForBooking(q, quoteDays, quoteLines);
  const audits = (await auditFor([b.id])).filter((a) => a.entity === "booking");
  const drift = priceDrift(b, { id: q.id, price: pricesInBooking(b, p) }, audits);
  // Chênh vài nghìn đồng do làm tròn USD ↔ VND không phải lệch giá
  if (!drift || isSmallRest(bookingToVnd(b, drift.soldTotal), bookingToVnd(b, Math.abs(drift.diff)))) return null;
  const canAct = canEditBookingQuotes(user, b) || can(user, "booking.edit_any");
  const rvLink = canViewBookingQuotes(user, b) ? <Link href={bookingQuoteUrl(b, q.revision)} className="font-semibold underline underline-offset-2">RV{q.revision}</Link> : <>RV{q.revision}</>;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-500/10 dark:text-amber-100">
      <span className="min-w-0 flex-1">
        Giá bán khác {rvLink} chính: <b className="tabular-nums">{drift.diff > 0 ? "+" : "−"}{moneyCur(Math.abs(drift.diff), b.currency)}</b>
        <span className="text-amber-800/80 dark:text-amber-200/80"> · giá bán {moneyCur(drift.soldTotal, b.currency)} · theo RV {moneyCur(drift.quoteTotal, b.currency)}</span>
        <InfoTip>Cập nhật: giá bán booking lấy theo RV chính (invoice nháp tính lại theo, invoice đã gửi giữ nguyên). Giữ: giữ giá bán, ghi nhật ký — cảnh báo hiện lại khi giá RV chính hoặc giá bán đổi.</InfoTip>
      </span>
      {canAct && <PriceDriftActions bookingId={b.id} />}
    </div>
  );
}
