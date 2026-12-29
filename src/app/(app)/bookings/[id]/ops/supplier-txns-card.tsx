import { InfoTip } from "@/components/info-tip";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VoidTxnButton } from "@/app/(app)/finance/_lib/finance-client";
import type { CoreDB as DB } from "@/lib/data/repo";
import type { FundOption } from "@/components/fund-select";
import { fmtDate } from "@/lib/domain/dates";
import { bookingGuideIds, guideSettle, isUnsettled } from "@/lib/domain/finance/guide";
import type { TxnKind } from "@/lib/domain/finance/types";
import { TXN_KIND_LABEL } from "@/lib/domain/labels";
import type { Booking, User } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { canManageFinance, canOpenGuideSettle, canVoidTxn, canWithdrawRequest } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { isOpenRequest, PAY_REQ_KIND_LABEL, PAY_REQ_STATUS_LABEL, type PaymentRequest, type PaymentRequestLine } from "@/lib/domain/payment-request";
import { bookingUrl } from "@/lib/trip-nav";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { AdvanceGuideDialog } from "../../../_trip/guide-money";
import { WithdrawRequestButton } from "./pending-client";

/** Tiền quay về công ty */
const moneyBack = (k: TxnKind) => k === "SUPPLIER_REFUND" || k === "INCOME";

/**
 * Tiền từng guide của tour (tạm ứng, còn giữ, quyết toán) + lịch sử trả NCC / NCC hoàn / tiền guide / chi, thu khác của 1 booking (giao dịch còn hiệu lực).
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
  const catName = new Map(d.finCategories.map((c) => [c.id, c.name]));
  const moneyTxns = d.finTxns
    .filter((t) => !t.voidedAt && t.bookingId === b.id && (t.kind === "SUPPLIER_PAY" || t.kind === "SUPPLIER_REFUND" || t.kind.startsWith("GUIDE_") || t.kind === "EXPENSE" || t.kind === "INCOME" || (t.kind === "CUSTOMER_IN" && t.resourceId)))
    .sort((a, c) => c.date.localeCompare(a.date));
  const guides = bookingGuideIds(b.id, d).map((id) => ({ id, st: guideSettle(id, b.id, d) }));
  // Gợi ý tạm ứng trừ cả phần đang đề nghị, không thì bấm lần nữa là ứng hai lần
  const asked = (id: string) => (payReqs?.requests ?? []).filter((r) => r.kind === "ADVANCE" && r.resourceId === id && isOpenRequest(r)).reduce((t, r) => t + (payReqs?.lines ?? []).filter((l) => l.requestId === r.id && l.bookingId === b.id).reduce((n, l) => n + l.amount, 0), 0);
  const suggest = new Map(guides.map((g) => [g.id, Math.max(0, g.st.suggest - asked(g.id))]));
  const recent = new Date(Date.now() - 30 * 86400e3).toISOString();
  const myLines = (payReqs?.lines ?? []).filter((l) => l.bookingId === b.id);
  const reqs = (payReqs?.requests ?? [])
    .filter((r) => r.kind !== "REFUND" && (r.status === "PENDING" || r.status === "ORDERED" || (r.status === "REJECTED" && (r.rejectedAt ?? "") >= recent)) && myLines.some((l) => l.requestId === r.id))
    .map((r) => ({ r, amount: myLines.filter((l) => l.requestId === r.id).reduce((t, l) => t + l.amount, 0), total: myLines.length }))
    .sort((a, c) => c.r.requestedAt.localeCompare(a.r.requestedAt));
  if (moneyTxns.length === 0 && !canPay && reqs.length === 0 && guides.length === 0) return null;
  return (
    <Card className={className ? `gap-3 ${className}` : "gap-3"}>
      <CardHeader>
        <CardTitle>Trả NCC, guide, chi khác<InfoTip>Các khoản đã ghi cho booking này, gồm phí ngân hàng và chi / thu khác kế toán gắn vào booking (tính vào lãi tour). Lô trả gộp: xem cả lô ở Tài chính › Sổ thu chi.</InfoTip></CardTitle>
        {canPay && b.opsStatus !== "NOT_SENT" && <CardAction className="flex flex-wrap justify-end gap-2">
          <AdvanceGuideDialog
            bookingId={b.id} funds={funds} methods={d.settings.paymentMethods} today={today} requestOnly={!canManageFinance(user)}
            guides={d.resources.filter((r) => r.kind === "GUIDE" && (r.active || suggest.has(r.id))).map((r) => ({ id: r.id, name: r.name, onTour: suggest.has(r.id), suggest: suggest.get(r.id) ?? 0 }))}
          />
        </CardAction>}
      </CardHeader>
      {guides.length > 0 && b.opsStatus !== "NOT_SENT" && (
        <CardContent>
          <ul className="divide-y rounded-md border text-sm">
            {guides.map(({ id, st: { balance: g, mine } }) => {
              const plan = mine.reduce((t, l) => t + l.left, 0);
              return (
                <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="font-medium">{resName.get(id)}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {[g.advance > 0 && `tạm ứng ${money(g.advance)}`, g.collected > 0 && `thu hộ ${money(g.collected)}`, g.spend > 0 && `đã quyết toán ${money(g.spend)}`, plan > 0 && `còn phải chi ${money(plan)}`].filter(Boolean).join(" · ") || "chưa có khoản nào"}
                    </span>
                  </span>
                  {isUnsettled(g) && <span className="text-xs text-amber-700 tabular-nums">{g.outstanding > 0 ? "còn giữ" : "công ty nợ"} {money(Math.abs(g.outstanding))}</span>}
                  {canOpenGuideSettle(user, b) && <Button asChild size="sm" variant={isUnsettled(g) && b.endDate <= today ? "default" : "outline"} className="h-7 print:hidden"><Link href={`${bookingUrl(b, "costs")}/guide/${id}`}>Quyết toán</Link></Button>}
                </li>
              );
            })}
          </ul>
        </CardContent>
      )}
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
                {r.status === "PENDING" && canWithdrawRequest(user, r, payReqs!.lines, d.bookings) && <WithdrawRequestButton id={r.id} label={`${r.supplierName ?? "đề nghị"} ${money(r.amount)}`} />}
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
                <TableHead>Nội dung</TableHead>
                <TableHead>Quỹ · phương thức</TableHead>
                <TableHead className="text-right">Số tiền</TableHead>
                <TableHead className="pr-6"><span className="sr-only">Thao tác</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {moneyTxns.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="pl-6 whitespace-nowrap">{fmtDate(t.date)}</TableCell>
                  <TableCell className="whitespace-nowrap">{t.kind === "CUSTOMER_IN" ? "Guide thu hộ khách" : t.kind === "EXPENSE" ? "Chi khác" : TXN_KIND_LABEL[t.kind]}{t.needsConfirm && <span className="block text-xs text-amber-700" title={t.flagNote}>{t.flagNote ? "kế toán chưa thấy tiền" : "chờ kế toán xác nhận"}</span>}{t.batchId && t.kind === "SUPPLIER_PAY" && <span className="ml-1 rounded bg-muted px-1 text-xs text-muted-foreground">lô gộp</span>}</TableCell>
                  <TableCell>{t.opsServiceId ? svcName.get(t.opsServiceId) : t.categoryId ? catName.get(t.categoryId) : null}{t.resourceId && <span className="text-muted-foreground">{t.opsServiceId ? " · " : ""}{resName.get(t.resourceId)}</span>}{t.note && <div className="text-xs text-muted-foreground">{t.note}</div>}</TableCell>
                  <TableCell className="text-xs">{[t.accountId ? fundName.get(t.accountId) : undefined, t.method].filter(Boolean).join(" · ") || "—"}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", moneyBack(t.kind) && "text-emerald-700")}>{moneyBack(t.kind) ? "+" : ""}{money(t.amount)}</TableCell>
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
