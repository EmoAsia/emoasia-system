import "server-only";
import type { FundOption } from "@/components/fund-select";
import { financeEnabled } from "../features";
import { db, type DB } from "./repo";

/** Quỹ đang dùng để chọn khi ghi tiền — chỉ khi bật module Tài chính */
export function fundOptionsOf(d: Pick<DB, "settings" | "finAccounts">): FundOption[] | undefined {
  if (!financeEnabled(d.settings)) return undefined;
  return d.finAccounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, currency: a.currency, holder: a.holder, methods: a.methods }));
}

export async function fundOptions(): Promise<FundOption[] | undefined> {
  return fundOptionsOf(await db());
}

/** Module Tài chính bật + có quỹ thì tiền thật vào / ra phải ghi rõ quỹ, không thì số dư quỹ sai. Trả câu lỗi hoặc undefined */
export function fundError(d: Pick<DB, "settings" | "finAccounts">, accountId: string | undefined): string | undefined {
  const funds = d.finAccounts.filter((a) => a.active);
  if (accountId) return funds.some((a) => a.id === accountId) ? undefined : "Quỹ không hợp lệ";
  return financeEnabled(d.settings) && funds.length ? "Chọn quỹ" : undefined;
}
