import { canManageFinance } from "@/lib/rbac";
import { InfoTip } from "@/components/info-tip";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VoidTxnButton } from "@/app/(app)/finance/_lib/finance-client";
import type { CoreDB as DB } from "@/lib/data/repo";
import type { FundOption } from "@/components/fund-select";
import { fmtDate } from "@/lib/domain/dates";
import { guideAdvances } from "@/lib/domain/finance/txn";
import { TXN_KIND_LABEL } from "@/lib/domain/labels";
import type { Booking, User } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { canVoidTxn } from "@/lib/rbac";
import { PAY_REQ_KIND_LABEL, PAY_REQ_STATUS_LABEL, type PaymentRequest, type PaymentRequestLine } from "@/lib/domain/payment-request";
import { GuideTxnDialog } from "./ops-actions";
import { WithdrawRequestButton } from "./pending-client";

/**
 * Lịch sử trả NCC + tạm ứng / hoàn ứng guide của 1 booking (giao dịch còn hiệu lực).
 * Dùng ở Phiếu điều tour và Tài chính › Chi.
 */
export function SupplierTxnsCard({ d, b, user, canPay, funds, today, className, payReqs }: {
  d: DB;
  b: Booking;
  user: User;
  canPay: boolean;
  funds?: FundOption[];
  today: string;
  className?: string;
  /** Đề nghị thanh toán (D26) — hiện đề nghị đang chạy / bị từ chối 30 ngày gần đây của booking */
  payReqs?: { requests: PaymentRequest[]; lines: PaymentRequestLine[] };
}) {
  const services = d.services.filter((s) => s.bookingId === b.id);
  const svcName = new Map(services.map((s) => [s.id, `${s.supplierName ? `${s.supplierName} · ` : ""}${s.description}`]));
  const fundName = new Map(d.finAccounts.map((a) => [a.id, a.name]));
  const resName = new Map(d.resources.map((r) => [r.id, r.name]));
  const moneyTxns = d.finTxns
    .filter((t) => !t.voidedAt && t.bookingId === b.id && (t.kind === "SUPPLIER_PAY" || t.kind.startsWith("GUIDE_")))
    .sort((a, c) => c.date.localeCompare(a.date));
  const guideHeld = guideAdvances(d.finTxns).filter((g) => g.bookingId === b.id && g.outstanding > 0.5);
  const recent = new Date(Date.now() - 30 * 86400e3).toISOString();
  const myLines = (payReqs?.lines ?? []).filter((l) => l.bookingId === b.id);
  const reqs = (payReqs?.requests ?? [])
    .filter((r) => (r.status === "PENDING" || r.status === "ORDERED" || (r.status === "REJECTED" && (r.rejectedAt ?? "") >= recent)) && myLines.some((l) => l.requestId === r.id))
    .map((r) => ({ r, amount: myLines.filter((l) => l.requestId === r.id).reduce((t, l) => t + l.amount, 0), total: myLines.length }))
    .sort((a, c) => c.r.requestedAt.localeCompare(a.r.requestedAt));
  if (moneyTxns.length === 0 && !canPay && reqs.length === 0) return null;
  return (
    <Card className={className ? `gap-3 ${className}` : "gap-3"}>
      <CardHeader>
        <CardTitle>Lịch sử trả NCC & tạm ứng guide<InfoTip>Các khoản đã ghi cho booking này. Lô trả gộp: xem cả lô ở Tài chính › Thu chi.</InfoTip></CardTitle>
        {canPay && b.opsStatus !== "NOT_SENT" && <CardAction className="flex flex-wrap justify-end gap-2">
          <GuideTxnDialog bookingId={b.id} guides={d.resources.filter((r) => r.kind === "GUIDE" && r.active).map((r) => ({ id: r.id, name: r.name }))} funds={funds} methods={d.settings.paymentMethods} today={today} requestOnly={!canManageFinance(user)} />
        </CardAction>}
        {guideHeld.length > 0 && <CardDescription className="text-amber-700">Guide còn giữ: {guideHeld.map((g) => `${resName.get(g.resourceId) ?? "Guide"} ${money(g.outstanding)}đ`).join(" · ")}</CardDescription>}
      </CardHeader>
      {reqs.length > 0 && (
        <CardContent>
          <ul className="divide-y rounded-md border text-sm">
            {reqs.map(({ r, amount }) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                <span className={r.status === "REJECTED" ? "text-rose-700" : "text-amber-700"}>{PAY_REQ_STATUS_LABEL[r.status]}</span>
                <span className="min-w-0 flex-1">{r.supplierName ?? (r.resourceId ? resName.get(r.resourceId) : undefined) ?? "NCC"} <span className="text-xs text-muted-foreground">· {PAY_REQ_KIND_LABEL[r.kind]}{r.dueDate ? ` · hạn ${fmtDate(r.dueDate)}` : ""}</span>
                  {r.rejectReason && r.status === "REJECTED" && <span className="block text-xs text-muted-foreground">{r.rejectReason}</span>}
                </span>
                <span className="tabular-nums">{money(amount)}{amount !== r.amount && <span className="text-xs text-muted-foreground"> / {money(r.amount)}</span>}</span>
                {r.status === "PENDING" && (r.requestedById === user.id || canManageFinance(user)) && <WithdrawRequestButton id={r.id} label={`${r.supplierName ?? "đề nghị"} ${money(r.amount)}`} />}
              </li>
            ))}
          </ul>
        </CardContent>
      )}
      <CardContent className="overflow-x-auto px-0">
        {moneyTxns.length === 0 ? <p className="px-6 text-sm text-muted-foreground">Chưa có khoản chi.</p> : (
          <Table className="min-w-[40rem]">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Ngày</TableHead>
                <TableHead>Loại</TableHead>
                <TableHead>Dịch vụ / guide</TableHead>
                <TableHead>Quỹ · phương thức</TableHead>
                <TableHead className="text-right">Số tiền</TableHead>
                <TableHead className="pr-6"><span className="sr-only">Thao tác</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {moneyTxns.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="pl-6 whitespace-nowrap">{fmtDate(t.date)}</TableCell>
                  <TableCell className="whitespace-nowrap">{TXN_KIND_LABEL[t.kind]}{t.batchId && <span className="ml-1 rounded bg-muted px-1 text-xs text-muted-foreground">lô gộp</span>}</TableCell>
                  <TableCell>{t.opsServiceId ? svcName.get(t.opsServiceId) : null}{t.resourceId && <span className="text-muted-foreground">{t.opsServiceId ? " · " : ""}{resName.get(t.resourceId)}</span>}{t.note && <div className="text-xs text-muted-foreground">{t.note}</div>}</TableCell>
                  <TableCell className="text-xs">{[t.accountId ? fundName.get(t.accountId) : undefined, t.method].filter(Boolean).join(" · ") || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(t.amount)}</TableCell>
                  <TableCell className="pr-6 text-right whitespace-nowrap">
                    {!t.batchId && canVoidTxn(user, t) && <VoidTxnButton id={t.id} label={`${TXN_KIND_LABEL[t.kind]} ${money(t.amount)}`} />}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
