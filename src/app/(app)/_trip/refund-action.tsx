import { refundForm } from "@/lib/data/customer-pay";
import { payRequestsData } from "@/lib/data/payment-requests";
import type { CoreDB } from "@/lib/data/repo";
import type { BookingFinance } from "@/lib/domain/finance";
import { isOpenRequest } from "@/lib/domain/payment-request";
import type { Booking, User } from "@/lib/domain/types";
import { RefundDialog } from "./refund-dialog";

/** Nút Hoàn tiền khách, điền sẵn số còn phải hoàn trừ đề nghị đang chạy. `whenDue`: hết khoản phải hoàn thì ẩn nút */
export async function RefundAction({ d, user, b, f, today, whenDue, trigger }: { d: CoreDB; user: User; b: Booking; f: BookingFinance; today: string; whenDue?: boolean; trigger?: React.ReactNode }) {
  const { requests, lines } = await payRequestsData();
  const ids = new Set(lines.filter((l) => l.bookingId === b.id).map((l) => l.requestId));
  const form = refundForm(d, user, b, f, today, requests.filter((r) => r.kind === "REFUND" && isOpenRequest(r) && ids.has(r.id)).reduce((t, r) => t + r.amount, 0));
  return whenDue && !form.amount ? null : <RefundDialog {...form} trigger={trigger} />;
}
