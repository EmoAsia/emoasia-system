import Link from "next/link";
import { notFound } from "next/navigation";
import { chipCls } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { db } from "@/lib/data/repo";
import { fundOptionsOf, prepaidFunds } from "@/lib/data/funds";
import { supplierExtras } from "@/lib/data/suppliers";
import { bookingContact, guideIdOf, payBank, paymentTermsLabel } from "@/lib/domain/suppliers";
import { addDays, todayISO } from "@/lib/domain/dates";
import { coverByGuide, guideCover } from "@/lib/domain/finance/guide";
import { outstandingBySupplier, supplierOverpaid } from "@/lib/domain/supplier-ledger";
import { SupplierRefundList } from "../../_trip/supplier-refunds";
import { agingBySupplier, bankUnverified } from "@/lib/domain/supplier-alerts";
import { moneyShort } from "@/lib/format";
import { can, canEditOps, canManageFinance, canOperateBooking, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { PayablesBoard, type PayGroup } from "./payables-client";
import { payRequestsData } from "@/lib/data/payment-requests";
import { isOpenRequest, requestedByService } from "@/lib/domain/payment-request";

export const metadata = { title: "Trả nhà cung cấp" };
export const dynamic = "force-dynamic";

/** Trả NCC gộp theo nhà cung cấp (nhiều booking một lần) + theo dõi hoá đơn */
export default async function PayablesPage({ searchParams }: { searchParams: Promise<{ open?: string; all?: string }> }) {
  const { open: openKey, all: showAll } = await searchParams;
  const user = await requireUser();
  if (!canEditOps(user) && !can(user, "finance.view_all")) notFound();
  const d = await db();
  const today = todayISO();
  // Ops: mặc định khoản của booking mình phụ trách (kèm số quá hạn, tuổi nợ), bấm Tất cả để xem cả công ty; kế toán / quản lý thấy hết
  const mineOnly = canEditOps(user) && !can(user, "ops.edit_all") && !canManageFinance(user), mine = mineOnly && !showAll;
  const visible = d.bookings.filter((b) => canSeeBooking(user, b) && (!mine || canOperateBooking(user, b))), seen = new Set(visible.map((b) => b.id));
  const ex = await supplierExtras();
  const pr = await payRequestsData();
  const requested = requestedByService(pr.requests, pr.lines);
  const supById = new Map(d.suppliers.map((x) => [x.id, x]));
  const services = d.services.filter((s) => seen.has(s.bookingId));
  const raw = outstandingBySupplier(services, d.supplierPayments, visible, (id) => supById.get(id), guideCover(d));
  const over = supplierOverpaid(services, d.supplierPayments, visible);
  const funds = fundOptionsOf(d), prepaid = prepaidFunds(d);
  // Tạm ứng guide đang chờ kế toán chi: dòng của guide coi như đang đề nghị, không đề nghị thêm lần nữa
  const lineOf = new Map(raw.flatMap((g) => g.items).map((i) => [i.service.id, i]));
  const openAdvance = pr.requests.filter((r) => r.kind === "ADVANCE" && isOpenRequest(r)).flatMap((r) => pr.lines.filter((l) => l.requestId === r.id).map((l) => ({ resourceId: r.resourceId, bookingId: l.bookingId, amount: l.amount })));
  for (const [id, n] of coverByGuide(services, (s) => (lineOf.get(s.id)?.due ?? 0) - (requested.get(s.id) ?? 0), openAdvance)) requested.set(id, (requested.get(id) ?? 0) + n);
  const groups: PayGroup[] = raw.map((g) => {
    const guideId = guideIdOf(g.key);
    const guide = guideId ? d.resources.find((x) => x.id === guideId) : undefined;
    const sup = guideId ? undefined : g.supplierId ? d.suppliers.find((x) => x.id === g.supplierId) : d.suppliers.find((x) => x.name.toLowerCase() === g.name.toLowerCase());
    const contact = sup ? bookingContact(ex.contactsOf.get(sup.id) ?? []) : undefined;
    const bank = sup ? payBank(ex.banksOf.get(sup.id) ?? []) : undefined;
    const bankText = bank ? `${bank.bankName} ${bank.accountNo}${bank.accountName ? ` (${bank.accountName})` : ""}${bank.verifiedAt ? "" : " — chưa xác minh"}` : sup?.bankInfo;
    return {
      key: g.key, name: g.name, phone: contact?.phone ?? sup?.phone ?? guide?.phone, bank: bankText, terms: sup ? paymentTermsLabel(sup) : undefined, depositPct: sup?.depositPct, total: g.total,
      bankUnverified: !!sup && bankUnverified(ex.banksOf.get(sup.id) ?? []),
      prepaid: g.supplierId && (prepaid.get(g.supplierId)?.balance ?? 0) > 0.5 ? prepaid.get(g.supplierId) : undefined, guideId,
      items: g.items.map((i) => ({
        canPay: canManageFinance(user) || canOperateBooking(user, i.booking),
        owner: d.users.find((u) => u.id === i.booking.opsOwnerId)?.name,
        serviceId: i.service.id, bookingId: i.booking.id, code: i.booking.code, customer: i.booking.customerName, description: i.service.description,
        date: i.service.date, dueDate: i.dueDate, amount: i.amount, paid: i.paid, due: i.due, requested: requested.get(i.service.id) ?? 0, invoiceNo: i.service.invoiceNo, invoiceReceivedAt: i.service.invoiceReceivedAt, status: i.service.status,
      })),
    };
  });
  const all = raw.flatMap((g) => g.items);
  const sum = (xs: typeof all) => xs.reduce((t, x) => t + x.due, 0);
  const overdue = all.filter((x) => x.dueDate && x.dueDate < today);
  const week = all.filter((x) => x.dueDate && x.dueDate >= today && x.dueDate <= addDays(today, 7));
  const byId = new Map(visible.map((b) => [b.id, b]));
  const noInvoice = services.filter((s) => { const b = byId.get(s.bookingId); return !!b && s.status === "BOOKED" && !s.invoiceReceivedAt && b.opsStatus !== "NOT_SENT" && (s.date ?? "9") < today; }).length;
  return (
    <>
      <PageHeader info={<>Hạn = hạn cọc NCC nếu có, không thì tính theo điều khoản thanh toán của NCC (trả sau N ngày, gộp cuối tháng…), chưa có điều khoản thì là ngày dùng dịch vụ. Điều hành chọn các khoản của một NCC (nhiều booking) rồi gửi kế toán một đề nghị thanh toán; kế toán lập lệnh và ghi đã chi ở Thu chi.</>} title="Trả nhà cung cấp" />
      <PageBody>
        {mineOnly && (
          <nav aria-label="Phạm vi" className="flex gap-1.5">
            <Link href="/operations/payables" aria-current={mine ? "page" : undefined} className={chipCls(mine)}>Tôi phụ trách</Link>
            <Link href="/operations/payables?all=1" aria-current={mine ? undefined : "page"} className={chipCls(!mine)}>Tất cả</Link>
          </nav>
        )}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Còn phải trả" value={moneyShort(sum(all))} hint={`${raw.length} nhà cung cấp · ${all.length} khoản`} />
          <StatCard label="Quá hạn" value={moneyShort(sum(overdue))} tone={overdue.length ? "bad" : "good"} hint={`${overdue.length} khoản`} />
          <StatCard label="Đến hạn 7 ngày tới" value={moneyShort(sum(week))} tone={week.length ? "warn" : undefined} hint={`${week.length} khoản`} />
          <StatCard label="Dịch vụ đã dùng chưa có hoá đơn" value={noInvoice} tone={noInvoice ? "warn" : "good"} info="Đã xác nhận, ngày dịch vụ đã qua" />
        </div>
        <SupplierRefundList d={d} user={user} rows={over} funds={funds} today={today} showBooking />
        <PayablesBoard aging={agingBySupplier(raw, today)} groups={groups} today={today} canPay={canEditOps(user) || canManageFinance(user)} direct={canManageFinance(user)} openKey={openKey} funds={funds} methods={d.settings.paymentMethods} />
      </PageBody>
    </>
  );
}
