import type { ISODate } from "./types";
import type { Product, ProductPrice, Supplier } from "./catalog";
import { addDays } from "./dates";
import {
  agingBuckets, contractState, currentContract, missingInfo, payBank, supplierStatus,
  type AgingBuckets, type SupplierBankAccount, type SupplierContract,
} from "./suppliers";

/** Cảnh báo NCC (D22 GĐ4) — mục "Cần xử lý" ở /suppliers và Hôm nay */
export type SupplierAlertKind = "contract_expiring" | "contract_expired" | "price_expiring" | "price_after_contract" | "missing_info" | "unverified_bank" | "option_review";

export const ALERT_KIND_LABEL: Record<SupplierAlertKind, string> = {
  contract_expiring: "Hợp đồng sắp hết hạn",
  contract_expired: "Hợp đồng đã hết hạn",
  price_expiring: "Giá sắp hết hạn",
  price_after_contract: "Giá vượt hạn hợp đồng",
  missing_info: "Thiếu thông tin",
  unverified_bank: "TK ngân hàng chưa xác minh",
  option_review: "Lựa chọn cần rà",
};

/** Ai xử lý: quản lý NCC (Ops Manager / Quản lý) hay kế toán (TK ngân hàng) */
export const alertAudience = (k: SupplierAlertKind): "status" | "bank" => (k === "unverified_bank" ? "bank" : "status");

export interface SupplierAlert {
  kind: SupplierAlertKind;
  /** Trống = dịch vụ chưa thuộc NCC nào (chỉ lựa chọn cần rà) */
  supplierId?: string;
  productId?: string;
  /** Mốc ngày liên quan (hết hạn) */
  date?: ISODate;
  text: string;
}

export const CONTRACT_WARN_DAYS = 60;
export const PRICE_WARN_DAYS = 30;

const dmy = (d: string) => d.split("-").reverse().join("/");

export interface AlertInput {
  today: ISODate;
  suppliers: Pick<Supplier, "id" | "name" | "status" | "active" | "types" | "category" | "paymentMethod" | "bankInfo">[];
  products: Pick<Product, "id" | "name" | "supplierId" | "active" | "needsReview">[];
  prices: Pick<ProductPrice, "productId" | "supplierId" | "contractId" | "validTo">[];
  contractsOf: Map<string, Pick<SupplierContract, "id" | "code" | "validFrom" | "validTo" | "active">[]>;
  contactsOf: Map<string, unknown[]>;
  banksOf: Map<string, Pick<SupplierBankAccount, "isDefault" | "verifiedAt">[]>;
  /** Còn phải trả theo NCC */
  owed: Map<string, number>;
  /** NCC đang dùng thực tế (có dịch vụ gần đây / còn nợ) — chỉ nhắc thiếu thông tin / hợp đồng hết hạn cho nhóm này */
  inUse: Set<string>;
}

/** TK trả tiền của NCC chưa xác minh (hoặc chưa có) — dùng cho cảnh báo và chặn mềm khi trả */
export function bankUnverified(banks: Pick<SupplierBankAccount, "isDefault" | "verifiedAt">[]): boolean {
  const b = payBank(banks);
  return !b || !b.verifiedAt;
}

export function supplierAlerts(x: AlertInput): SupplierAlert[] {
  const out: SupplierAlert[] = [];
  const { today } = x;
  const live = new Set(x.suppliers.filter((s) => { const st = supplierStatus(s); return st === "ACTIVE" || st === "DRAFT"; }).map((s) => s.id));
  const productById = new Map(x.products.map((p) => [p.id, p]));

  for (const s of x.suppliers) {
    const contracts = x.contractsOf.get(s.id) ?? [];
    const banks = x.banksOf.get(s.id) ?? [];
    if (live.has(s.id)) {
      const cur = currentContract(contracts, today);
      if (cur && contractState(cur, today, CONTRACT_WARN_DAYS) === "EXPIRING") {
        const renewed = contracts.some((c) => c !== cur && c.active && c.validTo > cur.validTo);
        if (!renewed) out.push({ kind: "contract_expiring", supplierId: s.id, date: cur.validTo, text: `Hợp đồng ${cur.code} hết hạn ${dmy(cur.validTo)}` });
      } else if (!cur && x.inUse.has(s.id)) {
        const last = contracts.filter((c) => c.active).sort((a, b) => b.validTo.localeCompare(a.validTo))[0];
        if (last) out.push({ kind: "contract_expired", supplierId: s.id, date: last.validTo, text: `Hợp đồng ${last.code} đã hết hạn ${dmy(last.validTo)}` });
      }
      if (x.inUse.has(s.id)) {
        const miss = missingInfo(s, x.contactsOf.get(s.id) ?? []);
        // Còn nợ mà chưa có TK → đã báo ở "TK chưa xác minh", không lặp lại
        if (!banks.length && !s.bankInfo && !(x.owed.get(s.id) ?? 0)) miss.push("tài khoản ngân hàng");
        if (miss.length) out.push({ kind: "missing_info", supplierId: s.id, text: `Thiếu ${miss.join(", ")}` });
      }
    }
    if ((x.owed.get(s.id) ?? 0) > 0 && bankUnverified(banks)) {
      out.push({ kind: "unverified_bank", supplierId: s.id, text: banks.length ? "Còn nợ, TK trả tiền chưa xác minh" : "Còn nợ, chưa có TK ngân hàng" });
    }
  }

  // Giá: mỗi (dịch vụ, NCC) lấy ngày hết hạn xa nhất — rơi vào 30 ngày tới mà chưa có giá kỳ sau → nhắc
  const maxTo = new Map<string, { productId: string; supplierId: string; to: ISODate }>();
  const contractById = new Map([...x.contractsOf.values()].flat().map((c) => [c.id, c]));
  const afterContract = new Map<string, SupplierAlert>();
  for (const pr of x.prices) {
    const p = productById.get(pr.productId);
    if (!p?.active) continue;
    const sid = pr.supplierId ?? p.supplierId;
    if (!sid || !live.has(sid)) continue;
    const k = `${p.id}|${sid}`;
    const cur = maxTo.get(k);
    if (!cur || pr.validTo > cur.to) maxTo.set(k, { productId: p.id, supplierId: sid, to: pr.validTo });
    const c = pr.contractId ? contractById.get(pr.contractId) : undefined;
    if (c && pr.validTo >= today && c.validTo < pr.validTo && !afterContract.has(k)) {
      afterContract.set(k, { kind: "price_after_contract", supplierId: sid, productId: p.id, date: c.validTo, text: `${p.name}: giá đến ${dmy(pr.validTo)}, hợp đồng ${c.code} hết ${dmy(c.validTo)}` });
    }
  }
  const horizon = addDays(today, PRICE_WARN_DAYS);
  for (const m of [...maxTo.values()].sort((a, b) => a.to.localeCompare(b.to))) {
    if (m.to >= today && m.to <= horizon) out.push({ kind: "price_expiring", supplierId: m.supplierId, productId: m.productId, date: m.to, text: `${productById.get(m.productId)!.name}: giá hết ${dmy(m.to)}, chưa có giá kỳ sau` });
  }
  out.push(...afterContract.values());

  for (const p of x.products) if (p.active && p.needsReview) out.push({ kind: "option_review", supplierId: p.supplierId, productId: p.id, text: `${p.name} (tạo nhanh từ báo giá)` });
  return out;
}

/** Gom cảnh báo theo NCC, NCC có cảnh báo gấp (ngày sớm) lên trước */
export function groupAlerts(alerts: SupplierAlert[]): { supplierId?: string; alerts: SupplierAlert[] }[] {
  const m = new Map<string, SupplierAlert[]>();
  for (const a of alerts) m.set(a.supplierId ?? "", [...(m.get(a.supplierId ?? "") ?? []), a]);
  const first = (xs: SupplierAlert[]) => xs.map((a) => a.date ?? "9999").sort()[0];
  return [...m.entries()].map(([k, xs]) => ({ supplierId: k || undefined, alerts: xs })).sort((a, b) => first(a.alerts).localeCompare(first(b.alerts)) || b.alerts.length - a.alerts.length);
}

export interface AgingRow extends AgingBuckets { key: string; name: string; supplierId?: string; total: number; overdue: number }

/** Tuổi nợ theo NCC (trang Trả NCC) — nhiều quá hạn lên trước */
export function agingBySupplier(groups: { key: string; name: string; supplierId?: string; items: { due: number; dueDate?: ISODate }[] }[], today: ISODate): AgingRow[] {
  return groups
    .map((g) => {
      const b = agingBuckets(g.items, today);
      const overdue = b.d1_30 + b.d31_60 + b.d60;
      return { key: g.key, name: g.name, supplierId: g.supplierId, ...b, total: overdue + b.notDue, overdue };
    })
    .sort((a, b) => b.d60 - a.d60 || b.overdue - a.overdue || b.total - a.total);
}
