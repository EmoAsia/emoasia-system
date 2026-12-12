import "server-only";
import type { FundOption } from "@/components/fund-select";
import { financeEnabled } from "../features";
import { db, type DB } from "./repo";

/** Quỹ đang dùng để chọn khi ghi tiền — chỉ khi bật module Tài chính */
export function fundOptionsOf(d: Pick<DB, "settings" | "finAccounts">): FundOption[] | undefined {
  if (!financeEnabled(d.settings)) return undefined;
  return d.finAccounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, currency: a.currency, holder: a.holder }));
}

export async function fundOptions(): Promise<FundOption[] | undefined> {
  return fundOptionsOf(await db());
}
