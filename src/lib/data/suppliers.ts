import "server-only";
import { cache } from "react";
import type { SupplierBankAccount, SupplierContact, SupplierContract } from "../domain/suppliers";
import { fromRow } from "./rows";
import { sql } from "./sql";

const TS = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS ${c}`;

/** Người liên hệ, tài khoản ngân hàng, hợp đồng của mọi NCC (D22) — nạp riêng, không nằm trong db() */
export const supplierExtras = cache(async () => {
  const s = await sql();
  const [contacts, banks, contracts] = await Promise.all([
    s.query("SELECT * FROM app.supplier_contact ORDER BY is_primary DESC, created_at").then((r) => r.map((x) => fromRow<SupplierContact>(x))),
    s.query(`SELECT id, supplier_id, bank_name, account_no, account_name, branch, currency, is_default, note, entered_by_id, verified_by_id, ${TS("verified_at")}
             FROM app.supplier_bank_account ORDER BY is_default DESC, created_at`).then((r) => r.map((x) => fromRow<SupplierBankAccount>(x))),
    s.query("SELECT * FROM app.supplier_contract ORDER BY valid_from DESC").then((r) => r.map((x) => fromRow<SupplierContract>(x))),
  ]);
  const by = <T extends { supplierId: string }>(xs: T[]) => xs.reduce((m, x) => m.set(x.supplierId, [...(m.get(x.supplierId) ?? []), x]), new Map<string, T[]>());
  return { contacts, banks, contracts, contactsOf: by(contacts), banksOf: by(banks), contractsOf: by(contracts) };
});
