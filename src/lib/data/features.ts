import "server-only";
import { quotesEnabled } from "../features";
import { db } from "./repo";

export const QUOTES_DISABLED = "Báo giá trong app đang tắt (Quản trị › Tính năng)";

/** Guard cho server action / route của báo giá & chương trình */
export async function quotesOn(): Promise<boolean> {
  return quotesEnabled((await db()).settings);
}
