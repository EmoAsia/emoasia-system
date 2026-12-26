import "server-only";
import type { FundOption } from "@/components/fund-select";
import { fundBalances, isPrepaid } from "../domain/finance/txn";
import { financeEnabled } from "../features";
import type { User } from "../domain/types";
import { canManageFinance } from "../rbac";
import type { DB } from "./repo";
import type { Query } from "./sql";

/**
 * Quỹ của công ty đang dùng, để chọn khi ghi tiền — chỉ khi bật module Tài chính (tiền trả trước ở NCC: `prepaidFunds`).
 * `user` có quyền tài chính thì kèm số dư (báo quỹ không đủ khi chi).
 */
export function fundOptionsOf(d: Pick<DB, "settings" | "finAccounts" | "finTxns">, user?: User): FundOption[] | undefined {
  if (!financeEnabled(d.settings)) return undefined;
  const accounts = d.finAccounts.filter((a) => a.active && !isPrepaid(a));
  const left = user && canManageFinance(user) ? new Map(fundBalances(accounts, d.finTxns, d.settings.usdRate).map((b) => [b.account.id, b.balance])) : undefined;
  return accounts.map((a) => ({ id: a.id, name: a.name, currency: a.currency, holder: a.holder, methods: a.methods, balance: left?.get(a.id) }));
}

/** Số dư trả trước theo NCC (id NCC → quỹ trả trước + số dư); NCC chưa từng trả trước thì không có */
export function prepaidFunds(d: Pick<DB, "settings" | "finAccounts" | "finTxns">): Map<string, FundOption & { balance: number }> {
  if (!financeEnabled(d.settings)) return new Map();
  return new Map(fundBalances(d.finAccounts.filter(isPrepaid), d.finTxns, d.settings.usdRate)
    .map((b) => [b.account.supplierId!, { id: b.account.id, name: b.account.name, currency: b.account.currency, prepaid: true, balance: Math.round(b.balance) }]));
}

/** Quỹ chọn được khi trả 1 NCC: quỹ công ty + tiền trả trước còn ở NCC đó */
export function payFunds(funds: FundOption[] | undefined, prepaid: ReturnType<typeof prepaidFunds>, supplierId?: string): FundOption[] | undefined {
  const p = supplierId ? prepaid.get(supplierId) : undefined;
  return p && p.balance > 0.5 ? [p, ...(funds ?? [])] : funds;
}

/** Quỹ trả trước của NCC, chưa có thì tạo (gọi trong transaction ghi tiền) */
export async function ensurePrepaidFund(q: Query, supplierId: string): Promise<string> {
  const find = async () => (await q<{ id: string }>("SELECT id FROM app.fin_account WHERE supplier_id = $1", [supplierId]))[0]?.id;
  const id = await find();
  if (id) return id;
  await q(
    `INSERT INTO app.fin_account (name, kind, currency, supplier_id, active, sort)
     SELECT 'Trả trước · ' || s.name || CASE WHEN EXISTS (SELECT 1 FROM app.fin_account a WHERE lower(a.name) = lower('Trả trước · ' || s.name)) THEN ' (' || coalesce(s.code, left(s.id::text, 8)) || ')' ELSE '' END, 'PREPAID', 'VND', s.id, true, 900
       FROM app.supplier s WHERE s.id = $1 ON CONFLICT DO NOTHING`, // hai người cùng nạp lần đầu: trùng cả tên lẫn NCC
    [supplierId],
  );
  return (await find())!;
}

/**
 * Module Tài chính bật + có quỹ thì tiền thật vào / ra phải ghi rõ quỹ, không thì số dư quỹ sai. Trả câu lỗi hoặc undefined.
 * `supplierId`: khoản của NCC này thì dùng được cả tiền trả trước còn ở NCC đó.
 */
export function fundError(d: Pick<DB, "settings" | "finAccounts">, accountId: string | undefined, supplierId?: string | null): string | undefined {
  const funds = d.finAccounts.filter((a) => a.active && (!isPrepaid(a) || a.supplierId === supplierId));
  if (accountId) return funds.some((a) => a.id === accountId) ? undefined : d.finAccounts.some((a) => a.id === accountId && isPrepaid(a)) ? "Quỹ trả trước chỉ dùng để trả đúng nhà cung cấp đó" : "Quỹ không hợp lệ";
  return financeEnabled(d.settings) && funds.some((a) => !isPrepaid(a)) ? "Chọn quỹ" : undefined;
}
