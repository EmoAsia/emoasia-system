import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import { db, quoteParts } from "@/lib/data/repo";
import { quotesOfOwner } from "@/lib/domain/quote-owner";
import { programMismatch } from "@/lib/domain/trip-change";
import type { Booking } from "@/lib/domain/types";
import { quotesEnabled } from "@/lib/features";
import { canEditBookingQuotes, canViewBookingQuotes } from "@/lib/rbac";
import { currentUser } from "@/lib/session";
import { bookingQuoteUrl } from "@/lib/trip-nav";
import { FitQuoteButton } from "./program-mismatch-actions";

/** Chương trình chính (khách đang giữ) lệch ngày / số ngày / số khách với booking → 1 dòng cảnh báo + tạo bản theo booking */
export async function ProgramMismatchBanner({ b }: { b: Booking }) {
  const user = await currentUser();
  const d = await db();
  if (!user || !quotesEnabled(d.settings) || !b.acceptedQuoteId || b.status === "CANCELLED" || b.opsStatus === "COMPLETED" || !canViewBookingQuotes(user, b)) return null;
  const main = d.quotes.find((x) => x.id === b.acceptedQuoteId);
  if (!main) return null;
  const revs = quotesOfOwner(d.quotes, { bookingId: b.id });
  const { quoteDays } = await quoteParts([main.id, ...revs.map((x) => x.id)]);
  const daysOf = (id: string) => quoteDays.filter((x) => x.quoteId === id).length;
  const off = programMismatch(main, daysOf(main.id), b);
  if (!off) return null;
  // Đã có bản mới đúng ngày + số khách → mở bản đó thay vì tạo thêm
  const ready = revs.filter((x) => x.revision > main.revision && x.status !== "DECLINED" && !programMismatch(x, daysOf(x.id), b)).at(-1);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-500/10 dark:text-amber-100">
      <span className="min-w-0 flex-1">
        Chương trình chính <Link href={bookingQuoteUrl(b, main.revision)} className="font-semibold underline underline-offset-2">RV{main.revision}</Link> <b>{off.program}</b>
        <span className="text-amber-800/80 dark:text-amber-200/80"> · booking {off.booking}</span>
        <InfoTip>Khách đang xem RV{main.revision}. Tạo RV theo booking: chép RV{main.revision}, số lượng dịch vụ, loại xe, giá tính lại theo ngày và số khách hiện tại; thêm / bớt ngày, gửi khách rồi đặt làm bản chính.</InfoTip>
      </span>
      {ready ? (
        <Button asChild size="sm" variant="outline" className="h-8 bg-card"><Link href={bookingQuoteUrl(b, ready.revision)}>Mở RV{ready.revision}</Link></Button>
      ) : canEditBookingQuotes(user, b) ? <FitQuoteButton bookingId={b.id} quoteId={main.id} /> : null}
    </div>
  );
}
