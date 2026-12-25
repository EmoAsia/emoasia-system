import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { allBookingViews, db } from "@/lib/data/repo";
import { fundOptionsOf, prepaidFunds } from "@/lib/data/funds";
import { bookingGuideIds } from "@/lib/domain/finance/guide";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import { PAYMENT_KIND_LABEL, TXN_KIND_LABEL } from "@/lib/domain/labels";
import { pickTab } from "@/lib/tabs";
import { canManageFinance } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { payRequestsData } from "@/lib/data/payment-requests";
import { supplierExtras } from "@/lib/data/suppliers";
import { todayISO } from "@/lib/domain/dates";
import { PAY_REQ_KIND_LABEL, PAY_REQ_STATUS_LABEL } from "@/lib/domain/payment-request";
import { bankUnverified } from "@/lib/domain/supplier-alerts";
import { payBank } from "@/lib/domain/suppliers";
import { IncomingTable, RecordIncomeButton, RequestTable, type IncomingRow, type PickBooking, type RequestRow } from "./cash-client";

export const metadata = { title: "Thu chi" };
export const dynamic = "force-dynamic";

const TABS = ["in", "order", "bank", "done"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { in: "Tiền về chờ xác nhận", order: "Chờ lập lệnh", bank: "Chờ ngân hàng duyệt", done: "Đã xong" };

/**
 * Thu chi (D26) — màn làm việc của Kế toán / Quản lý: tiền vào (tiền khách, NCC hoàn, guide hoàn ứng) sales / điều hành đã báo chờ xác nhận;
 * đề nghị chi (NCC, tạm ứng / chi bù guide, hoàn tiền khách): chờ lập lệnh → chờ ngân hàng duyệt → đã xong.
 */
export default async function CashPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  if (!canManageFinance(user)) notFound();
  const tab = pickTab((await searchParams).tab, TABS);
  const d = await db();
  const bookings = new Map(d.bookings.map((b) => [b.id, b]));
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const invNo = new Map(d.customerInvoices.map((i) => [i.id, i.invoiceNo]));
  const services = new Map(d.services.map((x) => [x.id, x]));
  const resources = new Map(d.resources.map((x) => [x.id, x]));
  const keptAt = new Map(d.finAccounts.filter((a) => a.supplierId).map((a) => [a.id, a.name]));
  const incoming: IncomingRow[] = d.finTxns
    .filter((t) => isAwaitingConfirm(t) && t.bookingId)
    .map((t) => {
      const b = bookings.get(t.bookingId!);
      const guide = t.resourceId ? resources.get(t.resourceId)?.name : undefined, sv = t.opsServiceId ? services.get(t.opsServiceId) : undefined;
      const customer = t.kind === "CUSTOMER_IN";
      return {
        id: t.id, href: `/bookings/${t.bookingId}/${customer ? "payments" : "costs"}`, bookingNo: b?.bookingNo ?? "—", customer: b?.customerName ?? "", date: t.date, amount: t.amount,
        original: t.currency === "USD" && t.originalAmount ? `${t.originalAmount.toLocaleString("en-US")} USD` : undefined,
        kind: customer ? (t.payKind ? PAYMENT_KIND_LABEL[t.payKind] : "Thanh toán") : TXN_KIND_LABEL[t.kind],
        detail: customer ? guide && `guide ${guide} thu hộ` : guide ?? (sv ? [sv.supplierName, sv.description].filter(Boolean).join(" · ") : undefined),
        invoice: t.invoiceId ? invNo.get(t.invoiceId) : undefined, method: (t.accountId && keptAt.get(t.accountId)) ?? t.method, by: t.createdById ? users.get(t.createdById) : undefined,
        // Guide thu hộ: tiền còn ở guide, xác nhận không cần chọn quỹ
        hasAccount: !!t.accountId || (customer && !!t.resourceId), flag: t.flagNote, note: t.note,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const [{ requests, lines }, ex] = await Promise.all([payRequestsData(), supplierExtras()]);
  const prepaid = prepaidFunds(d);
  const today = todayISO();
  const doneFrom = new Date(Date.now() - 60 * 86400e3).toISOString().slice(0, 10);
  const reqRows: RequestRow[] = requests.map((r) => {
    const ls = lines.filter((l) => l.requestId === r.id);
    const bks = [...new Set(ls.map((l) => l.bookingId))].map((id) => bookings.get(id)).filter((b) => !!b);
    const banks = r.supplierId ? ex.banksOf.get(r.supplierId) ?? [] : [];
    const bank = payBank(banks);
    const sup = r.supplierId ? d.suppliers.find((x) => x.id === r.supplierId) : undefined;
    const guide = r.resourceId ? resources.get(r.resourceId) : undefined;
    return {
      id: r.id, status: r.status, statusLabel: PAY_REQ_STATUS_LABEL[r.status], kind: PAY_REQ_KIND_LABEL[r.kind],
      payee: r.supplierName ?? sup?.name ?? guide?.name ?? "—", supplierId: r.supplierId,
      bank: bank ? `${bank.bankName} ··· ${bank.accountNo.slice(-4)}` : sup?.bankInfo,
      bankFull: bank ? `${bank.bankName} ${bank.accountNo}${bank.accountName ? ` · ${bank.accountName}` : ""}` : undefined,
      accountNo: bank?.accountNo, payeeInfo: r.payeeInfo, needPayee: !r.supplierId,
      prepaid: r.supplierId && (prepaid.get(r.supplierId)?.balance ?? 0) > 0.5 ? { id: prepaid.get(r.supplierId)!.id, balance: prepaid.get(r.supplierId)!.balance } : undefined,
      original: r.currency === "USD" && r.originalAmount ? `${r.originalAmount.toLocaleString("en-US")} USD` : undefined,
      unverified: !!r.supplierId && bankUnverified(banks),
      bookings: bks.map((b) => ({ href: `/bookings/${b.id}/${r.kind === "REFUND" ? "payments" : "costs"}`, no: b.bookingNo, customer: b.customerName })),
      services: ls.map((l) => (l.opsServiceId ? services.get(l.opsServiceId)?.description : undefined)).filter((x): x is string => !!x),
      amount: r.amount, due: r.dueDate, overdue: !!r.dueDate && r.dueDate < today && (r.status === "PENDING" || r.status === "ORDERED"),
      by: r.requestedById ? users.get(r.requestedById) : undefined, requestedAt: r.requestedAt.slice(0, 10),
      attachments: r.attachments, note: r.note, reason: r.rejectReason, paidDate: r.paidDate,
      doneAt: (r.paidAt ?? r.rejectedAt ?? r.requestedAt).slice(0, 10),
    };
  });
  const byDue = (a: RequestRow, b: RequestRow) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.requestedAt.localeCompare(b.requestedAt);
  const order = reqRows.filter((r) => r.status === "PENDING").sort(byDue);
  const bank = reqRows.filter((r) => r.status === "ORDERED").sort(byDue);
  const done = reqRows.filter((r) => (r.status === "PAID" || r.status === "REJECTED") && r.doneAt >= doneFrom).sort((a, b) => b.doneAt.localeCompare(a.doneAt));
  const counts: Record<Tab, number> = { in: incoming.length, order: order.length, bank: bank.length, done: done.length };
  const accounts = d.finAccounts.filter((a) => a.active && !a.supplierId).map((a) => ({ id: a.id, name: a.name }));
  // Nút Ghi tiền về: chọn booking (còn phải thu lên đầu)
  const recv = new Map((await allBookingViews(today)).map((v) => [v.booking.id, Math.max(0, v.finance.receivable)]));
  const pickBookings: PickBooking[] = d.bookings
    .filter((b) => b.status !== "CANCELLED")
    .map((b) => ({
      id: b.id, no: b.bookingNo, code: b.code ?? undefined, customer: b.customerName, start: b.startDate, receivable: recv.get(b.id) ?? 0,
      fxRate: b.currency === "USD" ? b.fxRate : undefined,
      guides: bookingGuideIds(b.id, d).map((id) => ({ id, name: resources.get(id)!.name })),
      invoices: d.customerInvoices.filter((i) => i.bookingId === b.id && i.status !== "VOID").map((i) => ({ id: i.id, label: `${i.invoiceNo}${i.title ? ` · ${i.title}` : ""}${i.billTo?.name ? ` · ${i.billTo.name}` : ""}` })),
    }))
    .sort((a, b) => Number(b.receivable > 0) - Number(a.receivable > 0) || a.start.localeCompare(b.start));
  return (
    <>
      <PageHeader title="Thu chi" actions={<RecordIncomeButton bookings={pickBookings} methods={d.settings.paymentMethods} usdRate={d.settings.usdRate} today={today} funds={fundOptionsOf(d)} />} info="Tiền khách, NCC hoàn, guide hoàn ứng do sales / điều hành báo: đối chiếu sao kê rồi xác nhận — chỉ khoản đã xác nhận mới tính vào số đã thu, quỹ và đợt invoice. Đề nghị chi (NCC, guide, hoàn tiền khách): lập lệnh trên ngân hàng → Quản lý duyệt → bấm Đã chi để ghi vào sổ." />
      <PageBody>
        <nav className="flex gap-1 overflow-x-auto border-b text-sm whitespace-nowrap" aria-label="Thu chi">
          {TABS.map((t) => (
            <Link key={t} href={t === "in" ? "/cash" : `/cash?tab=${t}`} className={cn("-mb-px border-b-2 px-3 py-2", tab === t ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {TAB_LABEL[t]} <span className="ml-1 text-xs text-muted-foreground tabular-nums">{counts[t]}</span>
            </Link>
          ))}
        </nav>
        {tab === "in" && <IncomingTable rows={incoming} accounts={accounts} />}
        {tab === "order" && <RequestTable key="order" stage="order" rows={order} accounts={accounts} />}
        {tab === "bank" && <RequestTable key="bank" stage="bank" rows={bank} accounts={accounts} />}
        {tab === "done" && <RequestTable key="done" stage="done" rows={done} accounts={accounts} />}
      </PageBody>
    </>
  );
}
