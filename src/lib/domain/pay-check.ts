/** Kiểm trước khi ghi tiền khách: khoản trùng, số tiền lạ → câu cảnh báo cho người ghi tick xác nhận (không chặn). Hàm thuần */
import { diffDays, fmtDate } from "./dates";
import type { BookingFinance } from "./finance";
import type { FinTxn } from "./finance/types";
import { priceTolerance } from "./invoice";

type Money = Pick<FinTxn, "currency" | "amount" | "originalAmount">;
const n = (v: number, cur: "VND" | "USD") => (cur === "USD" ? `${v.toLocaleString("en-US")} USD` : `${Math.round(v).toLocaleString("vi-VN")}đ`);
/** Số tiền theo đúng đơn vị khách trả: "1,000 USD" / "5.000.000đ" */
export const txnMoney = (t: Money) => (t.currency === "USD" && t.originalAmount ? n(t.originalAmount, "USD") : n(t.amount, "VND"));

/** Cùng một lần chuyển tiền ghi hai nơi (sales báo, Kế toán tự ghi) thường lệch vài ngày */
const SAME_DAYS = 7;

export function customerPayWarning(
  t: Money & Pick<FinTxn, "kind" | "date">,
  /** Tiền khách của booking, chưa huỷ (kể cả khoản chờ xác nhận) */
  others: (Money & Pick<FinTxn, "kind" | "date" | "needsConfirm">)[],
  f: Pick<BookingFinance, "receivable" | "price">,
): string | undefined {
  const same = others.find((x) => x.kind === t.kind && x.currency === t.currency && Math.abs(diffDays(x.date, t.date)) <= SAME_DAYS && (t.currency === "USD" ? x.originalAmount === t.originalAmount : x.amount === t.amount));
  if (same) return `Đã có khoản ${txnMoney(same)} ngày ${fmtDate(same.date)}${same.needsConfirm ? ", đang chờ xác nhận" : ""}. Có thể ghi trùng.`;
  if (t.kind === "CUSTOMER_IN" && t.amount > f.receivable * 1.5 && t.amount - f.receivable > priceTolerance(f.price))
    return f.receivable > 0 ? `Khách chỉ còn phải trả ${n(f.receivable, "VND")}, khoản này ${n(t.amount, "VND")}.` : `Booking đã thu đủ, khoản này ${n(t.amount, "VND")}.`;
  return undefined;
}

/** Ô xác nhận gửi lại đúng câu cảnh báo đã đọc ("on" = gọi thẳng action, không qua form) */
export const confirmed = (v: string | undefined, warning: string) => v === "on" || v === warning;
