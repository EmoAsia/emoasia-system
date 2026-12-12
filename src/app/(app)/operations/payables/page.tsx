import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { db } from "@/lib/data/repo";
import { fundOptions } from "@/lib/data/funds";
import { supplierExtras } from "@/lib/data/suppliers";
import { bookingContact, payBank, paymentTermsLabel } from "@/lib/domain/suppliers";
import { addDays, todayISO } from "@/lib/domain/dates";
import { outstandingBySupplier } from "@/lib/domain/supplier-ledger";
import { agingBySupplier, bankUnverified } from "@/lib/domain/supplier-alerts";
import { moneyShort } from "@/lib/format";
import { can, canEditOps, canManageFinance, canOperateBooking, canSeeBooking, txnNeedsConfirm } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { PayablesBoard, type PayGroup } from "./payables-client";
import { toPendingSupplierPayments, toRequestedSupplierPayments } from "@/lib/domain/finance/txn";

export const metadata = { title: "Trả nhà cung cấp" };
export const dynamic = "force-dynamic";

/** Trả NCC gộp theo nhà cung cấp (nhiều booking một lần) + theo dõi hoá đơn */
export default async function PayablesPage() {
  const user = await requireUser();
  if (!canEditOps(user) && !can(user, "finance.view_all")) notFound();
  const d = await db();
  const today = todayISO();
  // Ops: chỉ khoản của booking mình phụ trách; kế toán / quản lý thấy hết
  const visible = d.bookings.filter((b) => canSeeBooking(user, b));
  const ex = await supplierExtras();
  const supById = new Map(d.suppliers.map((x) => [x.id, x]));
  const visSvc = d.services.filter((s) => visible.some((b) => b.id === s.bookingId));
  // Khoản đã đề nghị (chờ Kế toán duyệt) không hiện là còn phải trả — tránh ghi trả trùng
  const raw = outstandingBySupplier(visSvc, toRequestedSupplierPayments(d.finTxns), visible, (id) => supById.get(id));
  const svcIds = new Set(visSvc.map((s) => s.id));
  const waiting = toPendingSupplierPayments(d.finTxns).filter((p) => svcIds.has(p.opsServiceId));
  const groups: PayGroup[] = raw.map((g) => {
    const sup = g.supplierId ? d.suppliers.find((x) => x.id === g.supplierId) : d.suppliers.find((x) => x.name.toLowerCase() === g.name.toLowerCase());
    const contact = sup ? bookingContact(ex.contactsOf.get(sup.id) ?? []) : undefined;
    const bank = sup ? payBank(ex.banksOf.get(sup.id) ?? []) : undefined;
    const bankText = bank ? `${bank.bankName} ${bank.accountNo}${bank.accountName ? ` (${bank.accountName})` : ""}${bank.verifiedAt ? "" : " — chưa xác minh"}` : sup?.bankInfo;
    return {
      key: g.key, name: g.name, phone: contact?.phone ?? sup?.phone, bank: bankText, terms: sup ? paymentTermsLabel(sup) : undefined, total: g.total,
      bankUnverified: !!sup && bankUnverified(ex.banksOf.get(sup.id) ?? []),
      items: g.items.map((i) => ({
        canPay: canManageFinance(user) || canOperateBooking(user, i.booking),
        serviceId: i.service.id, bookingId: i.booking.id, code: i.booking.code, customer: i.booking.customerName, description: i.service.description,
        date: i.service.date, dueDate: i.dueDate, amount: i.amount, paid: i.paid, due: i.due, invoiceNo: i.service.invoiceNo, invoiceReceivedAt: i.service.invoiceReceivedAt, status: i.service.status,
      })),
    };
  });
  const all = raw.flatMap((g) => g.items);
  const sum = (xs: typeof all) => xs.reduce((t, x) => t + x.due, 0);
  const overdue = all.filter((x) => x.dueDate && x.dueDate < today);
  const week = all.filter((x) => x.dueDate && x.dueDate >= today && x.dueDate <= addDays(today, 7));
  const noInvoice = d.services.filter((s) => { const b = visible.find((x) => x.id === s.bookingId); return !!b && s.status === "BOOKED" && !s.invoiceReceivedAt && b.opsStatus !== "NOT_SENT" && (s.date ?? "9") < today; }).length;
  return (
    <>
      <PageHeader info={<>Hạn = hạn cọc NCC nếu có, không thì tính theo điều khoản thanh toán của NCC (trả sau N ngày, gộp cuối tháng…), chưa có điều khoản thì là ngày dùng dịch vụ. Chọn các khoản cần trả của một NCC rồi ghi một lần — mỗi dịch vụ được ghi một dòng thanh toán cùng đợt.</>} title="Trả nhà cung cấp" />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Còn phải trả" value={moneyShort(sum(all))} hint={`${raw.length} nhà cung cấp · ${all.length} khoản${waiting.length ? ` · ${moneyShort(waiting.reduce((t, p) => t + p.amount, 0))} chờ KT duyệt` : ""}`} />
          <StatCard label="Quá hạn" value={moneyShort(sum(overdue))} tone={overdue.length ? "bad" : "good"} hint={`${overdue.length} khoản`} />
          <StatCard label="Đến hạn 7 ngày tới" value={moneyShort(sum(week))} tone={week.length ? "warn" : undefined} hint={`${week.length} khoản`} />
          <StatCard label="Dịch vụ đã dùng chưa có hoá đơn" value={noInvoice} tone={noInvoice ? "warn" : "good"} info="Đã xác nhận, ngày dịch vụ đã qua" />
        </div>
        <PayablesBoard aging={agingBySupplier(raw, today)} groups={groups} today={today} canPay={canEditOps(user) || canManageFinance(user)} funds={await fundOptions()} methods={d.settings.paymentMethods} needsApproval={txnNeedsConfirm(user)} />
      </PageBody>
    </>
  );
}
