import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { db } from "@/lib/data/repo";
import { addDays, todayISO } from "@/lib/domain/dates";
import { outstandingBySupplier } from "@/lib/domain/ops-docs";
import { moneyShort } from "@/lib/format";
import { can, canEditOps, canManageFinance } from "@/lib/rbac";
import { settlementEnabled } from "@/lib/features";
import { requireUser } from "@/lib/session";
import { PayablesBoard, type PayGroup } from "./payables-client";

export const metadata = { title: "Trả nhà cung cấp" };
export const dynamic = "force-dynamic";

/** Trả NCC gộp theo nhà cung cấp (nhiều booking một lần) + theo dõi hoá đơn */
export default async function PayablesPage() {
  const user = await requireUser();
  if (!canEditOps(user) && !can(user, "finance.view_all")) notFound();
  const d = await db();
  const today = todayISO();
  const raw = outstandingBySupplier(d.services, d.supplierPayments, d.bookings);
  const groups: PayGroup[] = raw.map((g) => {
    const sup = g.supplierId ? d.suppliers.find((x) => x.id === g.supplierId) : d.suppliers.find((x) => x.name.toLowerCase() === g.name.toLowerCase());
    return {
      key: g.key, name: g.name, phone: sup?.phone, bank: sup?.bankInfo, terms: sup?.paymentTerms, total: g.total,
      items: g.items.map((i) => ({
        serviceId: i.service.id, bookingId: i.booking.id, code: i.booking.code, customer: i.booking.customerName, description: i.service.description,
        date: i.service.date, dueDate: i.dueDate, amount: i.amount, paid: i.paid, due: i.due, invoiceNo: i.service.invoiceNo, invoiceReceivedAt: i.service.invoiceReceivedAt, status: i.service.status,
      })),
    };
  });
  const all = raw.flatMap((g) => g.items);
  const sum = (xs: typeof all) => xs.reduce((t, x) => t + x.due, 0);
  const overdue = all.filter((x) => x.dueDate && x.dueDate < today);
  const week = all.filter((x) => x.dueDate && x.dueDate >= today && x.dueDate <= addDays(today, 7));
  const noInvoice = d.services.filter((s) => s.status === "BOOKED" && !s.invoiceReceivedAt && d.bookings.find((b) => b.id === s.bookingId)?.opsStatus !== "NOT_SENT" && (s.date ?? "9") < today).length;
  return (
    <>
      <PageHeader title="Trả nhà cung cấp" />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Còn phải trả" value={moneyShort(sum(all))} hint={`${raw.length} nhà cung cấp · ${all.length} khoản`} />
          <StatCard label="Quá hạn" value={moneyShort(sum(overdue))} tone={overdue.length ? "bad" : "good"} hint={`${overdue.length} khoản`} />
          <StatCard label="Đến hạn 7 ngày tới" value={moneyShort(sum(week))} tone={week.length ? "warn" : undefined} hint={`${week.length} khoản`} />
          <StatCard label="Dịch vụ đã dùng chưa có hoá đơn" value={noInvoice} tone={noInvoice ? "warn" : "good"} hint="Đã xác nhận, ngày dịch vụ đã qua" />
        </div>
        <p className="text-sm text-muted-foreground">Hạn = hạn cọc NCC nếu có, không thì ngày dùng dịch vụ. Chọn các khoản cần trả của một NCC rồi ghi một lần — mỗi dịch vụ được ghi một dòng thanh toán cùng đợt.</p>
        <PayablesBoard groups={groups} today={today} canPay={canEditOps(user) || canManageFinance(user)} accounts={settlementEnabled(d.settings) ? d.finAccounts.filter((a) => a.active && a.kind !== "PERSONAL").map((a) => ({ id: a.id, name: a.name })) : undefined} />
      </PageBody>
    </>
  );
}
