import "server-only";
import { settlementChecks, settlementFigures } from "../domain/accounting";
import { todayISO } from "../domain/dates";
import { IMPORT_COST_DESCRIPTION } from "../domain/suppliers";
import type { Booking } from "../domain/types";
import { settlementEnabled } from "../features";
import type { DB } from "./seed";

/** Số liệu quyết toán của 1 booking */
export function settlementData(d: DB, b: Booking, today = todayISO()) {
  const services = d.services.filter((s) => s.bookingId === b.id);
  const payments = d.payments.filter((p) => p.bookingId === b.id);
  const adjustments = d.adjustments.filter((a) => a.bookingId === b.id);
  const ledger = d.guideLedger.filter((g) => g.bookingId === b.id);
  const budget = d.budgets.find((x) => x.bookingId === b.id);
  const f = settlementFigures({ booking: b, services, payments, supplierPayments: d.supplierPayments, adjustments, ledger, budget });
  const checks = settlementChecks(b, f, services, today, IMPORT_COST_DESCRIPTION);
  return { services, payments, adjustments, ledger, budget, f, checks };
}

/** Tuỳ chọn cho form ghi thanh toán khi bật Kế toán; undefined khi tắt */
export function paymentFinanceOptions(d: DB, bookingId: string) {
  if (!settlementEnabled(d.settings)) return undefined;
  const assigned = new Set([
    ...d.guideLedger.filter((g) => g.bookingId === bookingId).map((g) => g.resourceId),
    ...d.assignments.filter((a) => a.bookingId === bookingId).map((a) => a.resourceId),
  ]);
  const guides = d.resources
    .filter((r) => r.kind === "GUIDE" && (r.active || assigned.has(r.id)))
    .sort((a, x) => Number(assigned.has(x.id)) - Number(assigned.has(a.id)) || a.name.localeCompare(x.name, "vi"))
    .map((r) => ({ id: r.id, name: r.name }));
  return {
    accounts: d.finAccounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, kind: a.kind })),
    guides,
  };
}
