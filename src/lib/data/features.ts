import "server-only";
import { quotesEnabled } from "../features";
import { db } from "./repo";

export const QUOTES_DISABLED = "Báo giá trong app đang tắt (Cài đặt › Thông số)";

/** Guard cho server action / route của báo giá & chương trình */
export async function quotesOn(): Promise<boolean> {
  return quotesEnabled((await db()).settings);
}

export const SETTLEMENT_DISABLED = "Kế toán & quyết toán đang tắt (Cài đặt › Thông số)";

export async function settlementOn(): Promise<boolean> {
  const { settlementEnabled } = await import("../features");
  return settlementEnabled((await db()).settings);
}
