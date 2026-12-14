import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { db } from "@/lib/data/repo";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import { PAYMENT_KIND_LABEL } from "@/lib/domain/labels";
import { pickTab } from "@/lib/tabs";
import { canManageFinance } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { IncomingTable, type IncomingRow } from "./cash-client";

export const dynamic = "force-dynamic";

const TABS = ["in"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { in: "Tiền về chờ xác nhận" };

/**
 * Thu chi (D26) — màn làm việc của Kế toán / Quản lý: tiền khách sales đã báo chờ xác nhận;
 * đề nghị thanh toán NCC (chờ lập lệnh / chờ ngân hàng duyệt / đã xong) thêm ở đợt sau.
 */
export default async function CashPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  if (!canManageFinance(user)) notFound();
  const tab = pickTab((await searchParams).tab, TABS);
  const d = await db();
  const bookings = new Map(d.bookings.map((b) => [b.id, b]));
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const invNo = new Map(d.customerInvoices.map((i) => [i.id, i.invoiceNo]));
  const incoming: IncomingRow[] = d.finTxns
    .filter((t) => isAwaitingConfirm(t) && t.bookingId && (t.kind === "CUSTOMER_IN" || t.kind === "CUSTOMER_REFUND"))
    .map((t) => {
      const b = bookings.get(t.bookingId!);
      return {
        id: t.id, bookingId: t.bookingId!, bookingNo: b?.bookingNo ?? "—", customer: b?.customerName ?? "", date: t.date, amount: t.amount,
        original: t.currency === "USD" && t.originalAmount ? `${t.originalAmount.toLocaleString("en-US")} USD` : undefined,
        kind: t.kind === "CUSTOMER_REFUND" ? "Hoàn tiền" : t.payKind ? PAYMENT_KIND_LABEL[t.payKind] : "Thanh toán",
        invoice: t.invoiceId ? invNo.get(t.invoiceId) : undefined, method: t.method, by: t.createdById ? users.get(t.createdById) : undefined,
        hasAccount: !!t.accountId, flag: t.flagNote, note: t.note,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const counts: Record<Tab, number> = { in: incoming.length };
  const accounts = d.finAccounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name }));
  return (
    <>
      <PageHeader title="Thu chi" info="Tiền khách sales báo đã trả cần đối chiếu sao kê rồi xác nhận — chỉ khoản đã xác nhận mới tính vào số đã thu, quỹ và đợt invoice." />
      <PageBody>
        <nav className="flex gap-1 border-b text-sm" aria-label="Thu chi">
          {TABS.map((t) => (
            <Link key={t} href={t === "in" ? "/cash" : `/cash?tab=${t}`} className={cn("-mb-px border-b-2 px-3 py-2", tab === t ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {TAB_LABEL[t]} <span className="ml-1 text-xs text-muted-foreground tabular-nums">{counts[t]}</span>
            </Link>
          ))}
        </nav>
        {tab === "in" && <IncomingTable rows={incoming} accounts={accounts} />}
      </PageBody>
    </>
  );
}
