import { Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { citiesData } from "@/lib/data/cities";
import { db } from "@/lib/data/repo";
import { supplierExtras } from "@/lib/data/suppliers";
import { supplierAlertsData } from "@/lib/data/supplier-alerts";
import { alertAudience } from "@/lib/domain/supplier-alerts";
import { serviceAmount } from "@/lib/domain/finance";
import { todayISO } from "@/lib/domain/dates";
import { outstandingBySupplier } from "@/lib/domain/supplier-ledger";
import {
  bookingContact, contractState, currentContract, missingInfo, payBank, paymentTermsLabel, similarSupplier, supplierKey, supplierStatus, supplierTypes,
} from "@/lib/domain/suppliers";
import { moneyShort } from "@/lib/format";
import { canChangeSupplierCode, canEditSuppliers, canManageSupplierBank, canManageSupplierStatus, canViewSuppliers } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { SupplierAlertsCard } from "./alerts-card";
import { FreeTextLinker, SupplierDialog, SuppliersTable, type FreeTextRow, type SupplierRow } from "./supplier-client";

export const metadata = { title: "Nhà cung cấp" };
export const dynamic = "force-dynamic";

const dmy = (d: string) => d.split("-").reverse().join("/");

/** Danh sách nhà cung cấp (D22): hồ sơ, liên hệ, hợp đồng, công nợ */
export default async function SuppliersPage() {
  const user = await requireUser();
  if (!canViewSuppliers(user)) notFound();
  const [d, ex, cities] = await Promise.all([db(), supplierExtras(), citiesData()]);
  const today = todayISO();
  const cityById = new Map(cities.map((c) => [c.id, c]));
  const supById = new Map(d.suppliers.map((s) => [s.id, s]));
  const productCount = new Map<string, number>();
  for (const p of d.products) if (p.supplierId && p.active) productCount.set(p.supplierId, (productCount.get(p.supplierId) ?? 0) + 1);
  const owed = new Map(outstandingBySupplier(d.services, d.supplierPayments, d.bookings, (id) => supById.get(id)).filter((g) => g.supplierId).map((g) => [g.supplierId!, g]));

  const rows: SupplierRow[] = d.suppliers.map((s) => {
    const contacts = ex.contactsOf.get(s.id) ?? [];
    const c = bookingContact(contacts);
    const contracts = ex.contractsOf.get(s.id) ?? [];
    const cur = currentContract(contracts, today);
    const st = cur ? contractState(cur, today) : undefined;
    const g = owed.get(s.id);
    const bank = payBank(ex.banksOf.get(s.id) ?? []);
    const status = supplierStatus(s);
    const types = supplierTypes(s);
    const city = s.cityId ? cityById.get(s.cityId)?.nameEn ?? "" : "";
    return {
      id: s.id, code: s.code, name: s.name, types, type: types[0] ?? "", city, status,
      contact: c ? c.name : s.contactName ?? "",
      contactSub: c ? [c.phone, c.email].filter(Boolean).join(" · ") : s.phone ?? "",
      products: productCount.get(s.id) ?? 0,
      contract: cur ? `đến ${dmy(cur.validTo)}` : contracts.length ? "Hết hạn" : "",
      contractTone: !cur ? (contracts.length ? "red" : undefined) : st === "EXPIRING" ? "amber" : st === "FUTURE" ? "blue" : undefined,
      terms: paymentTermsLabel(s) ?? "",
      due: g?.total ?? 0,
      overdue: g?.items.filter((i) => i.dueDate && i.dueDate < today).reduce((t, i) => t + i.due, 0) ?? 0,
      missing: status === "DRAFT" || status === "ACTIVE" ? missingInfo(s, contacts).join(", ") : "",
      unverified: !!g && (!bank || !bank.verifiedAt),
    };
  });

  // Tên NCC gõ tay ở phiếu điều tour / yêu cầu NCC chưa gắn hồ sơ
  const known = d.suppliers.map((s) => s.name);
  const free = new Map<string, FreeTextRow & { bookingIds: Set<string> }>();
  for (const sv of d.services) {
    const name = sv.supplierName?.trim();
    if (!name || sv.supplierId || sv.status === "CANCELLED") continue;
    const k = supplierKey(name);
    if (!k) continue;
    const r = free.get(k) ?? { name, services: 0, bookings: 0, amount: 0, bookingIds: new Set<string>() };
    r.services++; r.amount += serviceAmount(sv); r.bookingIds.add(sv.bookingId);
    free.set(k, r);
  }
  const freeRows: FreeTextRow[] = [...free.values()]
    .map(({ bookingIds, ...r }) => {
      const sim = similarSupplier(r.name, known) ?? known.find((n) => supplierKey(n) === supplierKey(r.name));
      const sup = sim ? d.suppliers.find((s) => s.name === sim) : undefined;
      return { ...r, bookings: bookingIds.size, suggestId: sup?.id, suggestName: sup?.name };
    })
    .sort((a, b) => b.services - a.services);

  const active = rows.filter((r) => r.status === "ACTIVE").length;
  const drafts = rows.filter((r) => r.status === "DRAFT").length;
  const expiring = rows.filter((r) => r.contractTone === "amber").length;
  const overdue = rows.reduce((t, r) => t + r.overdue, 0);
  const unverified = rows.filter((r) => r.unverified).length;
  const cityOpts = cities.filter((c) => c.active).map((c) => ({ id: c.id, label: `${c.nameEn} (${c.code})` }));
  const edit = canEditSuppliers(user);
  const seeStatus = canManageSupplierStatus(user), seeBank = canManageSupplierBank(user);
  const alerts = seeStatus || seeBank ? (await supplierAlertsData()).alerts.filter((a) => (alertAudience(a.kind) === "bank" ? seeBank || seeStatus : seeStatus)) : [];

  return (
    <>
      <PageHeader
        title="Nhà cung cấp"
        info={<>Hồ sơ nhà cung cấp dùng chung cho danh mục giá, phiếu điều tour, yêu cầu đặt dịch vụ và trả NCC. Ops tạo NCC mới ở trạng thái Nháp; Ops Manager / Quản lý duyệt sang Đang dùng. Không xoá NCC — chuyển Ngưng dùng.</>}
        actions={edit && <SupplierDialog cities={cityOpts} canStatus={canManageSupplierStatus(user)} canCode={canChangeSupplierCode(user)} trigger={<Button size="sm"><Plus /> Thêm NCC</Button>} />}
      />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Đang dùng" value={active} hint={`${rows.length} hồ sơ`} />
          <StatCard label="Nháp cần hoàn thiện" value={drafts} tone={drafts ? "warn" : "good"} />
          <StatCard label="Hợp đồng sắp hết hạn" value={expiring} tone={expiring ? "warn" : "good"} info="Hết hạn trong 60 ngày tới" />
          <StatCard label="Công nợ quá hạn" value={moneyShort(overdue)} tone={overdue ? "bad" : "good"} hint={unverified ? `${unverified} NCC còn nợ chưa có TK đã xác minh` : undefined} />
        </div>
        <SupplierAlertsCard alerts={alerts} names={new Map(d.suppliers.map((s) => [s.id, s.name]))} />
        {freeRows.length > 0 && edit && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Tên NCC gõ tay chưa gắn hồ sơ ({freeRows.length})
                <InfoTip>Dịch vụ ở phiếu điều tour / yêu cầu NCC chỉ có tên, chưa trỏ tới hồ sơ NCC. Gắn vào hồ sơ có sẵn hoặc tạo NCC nháp để công nợ và lịch sử gom đúng một chỗ. Mỗi lần gắn được ghi nhật ký.</InfoTip>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <FreeTextLinker rows={freeRows.slice(0, 30)} suppliers={d.suppliers.filter((s) => supplierStatus(s) !== "BLOCKED").map((s) => ({ id: s.id, label: `${s.name} · ${s.code}` })).sort((a, b) => a.label.localeCompare(b.label))} />
            </CardContent>
          </Card>
        )}
        <SuppliersTable rows={rows} cities={[...new Set(rows.map((r) => r.city).filter(Boolean))].sort()} />
      </PageBody>
    </>
  );
}
