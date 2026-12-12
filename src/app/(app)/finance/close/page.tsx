import Link from "next/link";
import { FinanceNav } from "../_lib/finance-nav";
import { financePage } from "../_lib/context";
import { VatInvoiceDialog } from "../_lib/finance-client";
import { CompleteOpsButton, ReopenDialog } from "@/app/(app)/bookings/[id]/ops/ops-actions";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { computeView } from "@/lib/data/repo";
import { addDays, diffDays, fmtDate } from "@/lib/domain/dates";
import { canCompleteOps } from "@/lib/domain/finance";
import { CLOSE_FLAG_LABEL, closeCheck, isAwaitingClose, tourProfit } from "@/lib/domain/finance/reports";
import { money } from "@/lib/format";
import { canCloseTour, canManageFinance, canReopenTour, canSeeBooking } from "@/lib/rbac";
import { cn } from "@/lib/utils";

export const metadata = { title: "Chờ chốt · Tài chính" };
export const dynamic = "force-dynamic";

export default async function ClosePage() {
  const { user, d, tabs, today, closeCount, confirmCount } = await financePage("close");
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const closer = canCloseTour(user);
  const waiting = d.bookings
    .filter((b) => canSeeBooking(user, b) && isAwaitingClose(b, today))
    .sort((a, b) => a.endDate.localeCompare(b.endDate))
    .map((b) => {
      const services = d.services.filter((s) => s.bookingId === b.id);
      const v = computeView(d, b, today);
      return { b, p: tourProfit(b, v.finance), c: closeCheck(v.finance, services, d.finTxns, b.id, b), block: canCompleteOps(services) };
    });
  const recent = d.bookings
    .filter((b) => canSeeBooking(user, b) && b.opsStatus === "COMPLETED" && (b.opsCompletedAt ?? "") >= addDays(today, -30))
    .sort((a, b) => (b.opsCompletedAt ?? "").localeCompare(a.opsCompletedAt ?? ""))
    .map((b) => ({ b, p: tourProfit(b, computeView(d, b, today).finance) }));
  const vatEdit = canManageFinance(user);
  return (
    <>
      <PageHeader title="Tài chính" />
      <PageBody>
        <FinanceNav tabs={tabs} active="close" closeCount={closeCount} confirmCount={confirmCount} />
        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Tour chờ chốt ({waiting.length})<InfoTip>Tour đã kết thúc (hoặc đã huỷ) mà chưa chốt. Nhãn chỉ nhắc, không chặn — trừ dịch vụ chưa được NCC xác nhận. Điều hành bấm Điều xong ở trang điều hành; chốt: Kế toán, Quản lý; chốt xong giá bán + chi phí khoá, hoa hồng chốt, tiền vẫn ghi được.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto px-0">
            <Table className="min-w-[60rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Booking</TableHead>
                  <TableHead>Kết thúc</TableHead>
                  <TableHead>Điều hành · sales</TableHead>
                  <TableHead className="text-right">Doanh thu</TableHead>
                  <TableHead className="text-right">Chi phí</TableHead>
                  <TableHead className="text-right">Lãi</TableHead>
                  <TableHead>Còn vướng</TableHead>
                  <TableHead>HĐ VAT</TableHead>
                  <TableHead className="pr-6"><span className="sr-only">Chốt</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {waiting.map(({ b, p, c, block }) => {
                  const ago = diffDays(b.endDate, today);
                  return (
                    <TableRow key={b.id}>
                      <TableCell className="pl-6">
                        <Link href={`/bookings/${b.id}/ops`} className="font-medium hover:underline">{b.customerName}</Link>
                        <div className="font-mono text-xs text-muted-foreground">{b.code}{b.status === "CANCELLED" && " · huỷ"}</div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{fmtDate(b.endDate)}<div className={cn("text-xs", ago > 14 ? "text-rose-600" : "text-muted-foreground")}>{ago > 0 ? `${ago} ngày trước` : ago === 0 ? "hôm nay" : "chưa tới ngày (huỷ)"}</div></TableCell>
                      <TableCell className="text-xs">{users.get(b.opsOwnerId ?? "") ?? "—"}<div className="text-muted-foreground">{users.get(b.salesId)}</div>{b.opsDoneAt && <div className="text-emerald-700">Điều xong {fmtDate(b.opsDoneAt)}</div>}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(p.revenue)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(p.cost)}</TableCell>
                      <TableCell className={cn("text-right font-medium tabular-nums", p.profit < 0 && "text-rose-600")}>{money(p.profit)}</TableCell>
                      <TableCell>
                        <div className="flex max-w-64 flex-wrap gap-1">
                          {c.flags.map((f) => (
                            <ToneBadge key={f} t={f === "PENDING_SERVICES" ? "red" : "amber"}>
                              {CLOSE_FLAG_LABEL[f]}{f === "CUSTOMER_DUE" ? ` ${money(c.customerDue)}` : f === "SUPPLIER_DUE" ? ` ${money(c.supplierDue)}` : f === "GUIDE_HOLDING" ? ` ${money(c.guideHolding)}` : f === "PENDING_SERVICES" ? ` ${c.pendingServices}` : f === "MISSING_VAT_INVOICE" ? ` ${c.missingVat}` : f === "UNCONFIRMED_TXN" ? ` ${c.unconfirmed}` : ""}
                            </ToneBadge>
                          ))}
                          {c.flags.length === 0 && <ToneBadge t="green">Đủ</ToneBadge>}
                        </div>
                      </TableCell>
                      <TableCell>{vatEdit ? <VatInvoiceDialog bookingId={b.id} value={b.vatInvoiceNo} /> : b.vatInvoiceNo}</TableCell>
                      <TableCell className="pr-6 text-right">
                        {closer && (
                          <CompleteOpsButton
                            bookingId={b.id}
                            size="xs"
                            blocker={block.ok ? undefined : block.reason}
                            warn={c.flags.filter((f) => f !== "PENDING_SERVICES").map((f) => CLOSE_FLAG_LABEL[f]).join(", ") || undefined}
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {waiting.length === 0 && <TableRow><TableCell colSpan={9} className="py-8 text-center text-muted-foreground">Không có tour chờ chốt</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {recent.length > 0 && (
          <Card className="gap-3">
            <CardHeader><CardTitle>Đã chốt 30 ngày qua</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto px-0">
              <Table className="min-w-[44rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Booking</TableHead>
                    <TableHead>Chốt</TableHead>
                    <TableHead className="text-right">Doanh thu</TableHead>
                    <TableHead className="text-right">Chi phí</TableHead>
                    <TableHead className="text-right">Lãi</TableHead>
                    <TableHead className="pr-6"><span className="sr-only">Mở lại</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recent.map(({ b, p }) => (
                    <TableRow key={b.id}>
                      <TableCell className="pl-6"><Link href={`/bookings/${b.id}/ops`} className="hover:underline">{b.customerName}</Link> <span className="font-mono text-xs text-muted-foreground">{b.code}</span></TableCell>
                      <TableCell className="text-xs">{fmtDate(b.opsCompletedAt)} · {users.get(b.opsCompletedById ?? "")}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(p.revenue)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(p.cost)}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", p.profit < 0 && "text-rose-600")}>{money(p.profit)}</TableCell>
                      <TableCell className="pr-6 text-right">{canReopenTour(user) && <ReopenDialog bookingId={b.id} />}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </PageBody>
    </>
  );
}
