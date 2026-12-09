import "server-only";
import { cache } from "react";
import { addDays, todayISO } from "../domain/dates";
import { outstandingBySupplier } from "../domain/supplier-ledger";
import { supplierAlerts } from "../domain/supplier-alerts";
import { db } from "./repo";
import { supplierExtras } from "./suppliers";

/** Cảnh báo NCC (D22 GĐ4) — dùng chung cho /suppliers và Hôm nay */
export const supplierAlertsData = cache(async () => {
  const [d, ex] = await Promise.all([db(), supplierExtras()]);
  const today = todayISO();
  const supById = new Map(d.suppliers.map((s) => [s.id, s]));
  const owedGroups = outstandingBySupplier(d.services, d.supplierPayments, d.bookings, (id) => supById.get(id));
  const owed = new Map(owedGroups.filter((g) => g.supplierId).map((g) => [g.supplierId!, g.total]));
  // NCC đang dùng thực tế: có dịch vụ (không huỷ) trong 90 ngày qua trở đi, hoặc còn nợ
  const since = addDays(today, -90);
  const inUse = new Set(owed.keys());
  for (const s of d.services) if (s.supplierId && s.status !== "CANCELLED" && (s.date ?? "") >= since) inUse.add(s.supplierId);
  const alerts = supplierAlerts({
    today, suppliers: d.suppliers, products: d.products, prices: d.productPrices,
    contractsOf: ex.contractsOf, contactsOf: ex.contactsOf, banksOf: ex.banksOf, owed, inUse,
  });
  return { alerts, supById };
});
