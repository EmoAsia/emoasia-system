import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { incomeForm, incomingRows } from "@/lib/data/customer-pay";
import { db } from "@/lib/data/repo";
import { fundOptionsOf, prepaidFunds } from "@/lib/data/funds";
import { pickTab } from "@/lib/tabs";
import { TxnDialog } from "../finance/_lib/finance-client";
import { txnFormData } from "../finance/_lib/txn-form";
import { canManageFinance } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { payRequestsData } from "@/lib/data/payment-requests";
import { supplierExtras } from "@/lib/data/suppliers";
import { addDays, todayISO } from "@/lib/domain/dates";
import { PAY_REQ_KIND_LABEL, PAY_REQ_STATUS_LABEL } from "@/lib/domain/payment-request";
import { bankUnverified } from "@/lib/domain/supplier-alerts";
import { payBank } from "@/lib/domain/suppliers";
import { RequestTable, type RequestRow } from "./cash-client";
import { IncomingTable, RecordIncomeButton } from "./income-client";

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
  const resources = new Map(d.resources.map((x) => [x.id, x]));
  const services = new Map(d.services.map((x) => [x.id, x]));
  const [{ requests, lines }, ex] = await Promise.all([payRequestsData(), supplierExtras()]);
  const prepaid = prepaidFunds(d);
  const today = todayISO();
  const incoming = incomingRows(d, today);
  const doneFrom = addDays(today, -60), vnDay = (iso: string) => todayISO(new Date(iso));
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
      prepaid: r.supplierId && (prepaid.get(r.supplierId)?.balance ?? 0) > 0.5 ? prepaid.get(r.supplierId) : undefined,
      original: r.currency === "USD" && r.originalAmount ? `${r.originalAmount.toLocaleString("en-US")} USD` : undefined,
      unverified: !!r.supplierId && bankUnverified(banks),
      bookings: bks.map((b) => ({ id: b.id, href: `/bookings/${b.id}/${r.kind === "REFUND" ? "payments" : "costs"}`, no: b.bookingNo, customer: b.customerName, cancelled: b.status === "CANCELLED" })),
      dead: r.status === "PENDING" || r.status === "ORDERED" ? [...new Set(ls.map((l) => {
        const sv = l.opsServiceId ? services.get(l.opsServiceId) : undefined;
        if (sv) return sv.status === "CANCELLED" ? `Đã huỷ: ${sv.description}` : sv.pendingAction === "CANCEL" ? `Cần huỷ: ${sv.description}` : undefined;
        return r.kind === "ADVANCE" && bookings.get(l.bookingId)?.status === "CANCELLED" ? "Booking đã huỷ" : undefined;
      }).filter((x): x is string => !!x))] : [],
      services: ls.map((l) => (l.opsServiceId ? services.get(l.opsServiceId)?.description : undefined)).filter((x): x is string => !!x),
      amount: r.amount, due: r.dueDate, overdue: !!r.dueDate && r.dueDate < today && (r.status === "PENDING" || r.status === "ORDERED"),
      by: r.requestedById ? users.get(r.requestedById) : undefined, requestedAt: vnDay(r.requestedAt),
      attachments: r.attachments, note: r.note, reason: r.rejectReason, paidDate: r.paidDate,
      doneAt: vnDay(r.paidAt ?? r.rejectedAt ?? r.requestedAt),
    };
  });
  const byDue = (a: RequestRow, b: RequestRow) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.requestedAt.localeCompare(b.requestedAt);
  const order = reqRows.filter((r) => r.status === "PENDING").sort(byDue);
  const bank = reqRows.filter((r) => r.status === "ORDERED").sort(byDue);
  const done = reqRows.filter((r) => (r.status === "PAID" || r.status === "REJECTED") && r.doneAt >= doneFrom).sort((a, b) => b.doneAt.localeCompare(a.doneAt));
  const counts: Record<Tab, number> = { in: incoming.length, order: order.length, bank: bank.length, done: done.length };
  const funds = fundOptionsOf(d, user);
  return (
    <>
      <PageHeader title="Thu chi" actions={<><RecordIncomeButton {...await incomeForm(d, user, today)} />{!!funds?.length && <TxnDialog data={await txnFormData(d, user, today)} />}</>} info="Tiền khách, NCC hoàn, guide hoàn ứng do sales / điều hành báo: đối chiếu sao kê rồi xác nhận — chỉ khoản đã xác nhận mới tính vào số đã thu, quỹ và đợt invoice. Đề nghị chi (NCC, guide, hoàn tiền khách): lập lệnh trên ngân hàng → Quản lý duyệt → bấm Đã chi để ghi vào sổ." />
      <PageBody>
        <nav className="flex gap-1 overflow-x-auto border-b text-sm whitespace-nowrap" aria-label="Thu chi">
          {TABS.map((t) => (
            <Link key={t} href={t === "in" ? "/cash" : `/cash?tab=${t}`} className={cn("-mb-px border-b-2 px-3 py-2", tab === t ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {TAB_LABEL[t]} <span className="ml-1 text-xs text-muted-foreground tabular-nums">{counts[t]}</span>
            </Link>
          ))}
        </nav>
        {tab === "in" && <IncomingTable rows={incoming} funds={funds} today={today} />}
        {tab === "order" && <RequestTable key="order" stage="order" rows={order} funds={funds} />}
        {tab === "bank" && <RequestTable key="bank" stage="bank" rows={bank} funds={funds} />}
        {tab === "done" && <RequestTable key="done" stage="done" rows={done} funds={funds} />}
      </PageBody>
    </>
  );
}
