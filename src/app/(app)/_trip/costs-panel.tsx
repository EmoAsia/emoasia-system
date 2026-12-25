import { Button } from "@/components/ui/button";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { StatCard } from "@/components/stat-card";
import { ServiceStatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CoreDB as DB } from "@/lib/data/repo";
import { fundOptionsOf } from "@/lib/data/funds";
import { supplierExtras } from "@/lib/data/suppliers";
import { fmtDate } from "@/lib/domain/dates";
import { serviceAmount, type BookingFinance } from "@/lib/domain/finance";
import { guideAdvances } from "@/lib/domain/finance/txn";
import { groupBySupplier } from "@/lib/domain/ops";
import { bankUnverified } from "@/lib/domain/supplier-alerts";
import type { Booking, User } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { canManageFinance, canOperateBooking } from "@/lib/rbac";
import { bookingUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { PaySupplierDialog } from "../bookings/[id]/ops/ops-actions";
import { SupplierTxnsCard } from "../bookings/[id]/ops/supplier-txns-card";
import { payRequestsData } from "@/lib/data/payment-requests";
import { PAY_REQ_STATUS_LABEL, serviceRequestState } from "@/lib/domain/payment-request";
import { payeeKey, supplierKey } from "@/lib/domain/suppliers";

/**
 * Tài chính › Chi của booking: công nợ NCC theo từng nhà cung cấp (giá vốn, đã trả, còn nợ, nút trả),
 * rồi lịch sử trả NCC & tạm ứng guide. Giá vốn / NCC do điều hành nhập ở Phiếu điều tour.
 * Trả NCC: điều hành phụ trách + Kế toán / Quản lý (giống Phiếu điều tour).
 */
export async function CostsPanel({ d, b, user, finance, today }: { d: DB; b: Booking; user: User; finance: BookingFinance; today: string }) {
  const canPay = canOperateBooking(user, b) || canManageFinance(user);
  const funds = canPay ? fundOptionsOf(d) : undefined;
  const payGuard = canPay ? await supplierExtras() : undefined;
  const pr = await payRequestsData();
  const services = d.services.filter((s) => s.bookingId === b.id);
  const paidBySvc = new Map<string, number>();
  for (const p of d.supplierPayments) paidBySvc.set(p.opsServiceId, (paidBySvc.get(p.opsServiceId) ?? 0) + p.amount);
  const groups = groupBySupplier(services)
    .map((g) => {
      const rows = g.services
        .map((s) => ({ s, amt: serviceAmount(s), paid: paidBySvc.get(s.id) ?? 0 }))
        .filter((x) => x.amt > 0 || x.paid > 0)
        .sort((a, c) => (a.s.date ?? "9").localeCompare(c.s.date ?? "9"));
      const amt = rows.reduce((t, x) => t + x.amt, 0);
      const paid = rows.reduce((t, x) => t + x.paid, 0);
      return { ...g, rows, amt, paid };
    })
    .filter((g) => g.rows.length > 0)
    // Còn nợ nhiều lên trước
    .sort((a, c) => (c.amt - c.paid) - (a.amt - a.paid));
  const guideHeld = guideAdvances(d.finTxns).filter((g) => g.bookingId === b.id && g.outstanding > 0.5).reduce((t, g) => t + g.outstanding, 0);
  const nextDeposit = services
    .filter((s) => s.depositDue && s.status !== "CANCELLED" && (paidBySvc.get(s.id) ?? 0) < serviceAmount(s))
    .sort((a, c) => a.depositDue!.localeCompare(c.depositDue!))[0];

  return (
    <div className="@container space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 @3xl:grid-cols-4">
        <StatCard label="Tổng chi phí" value={money(finance.cost)} info="Không tính dịch vụ huỷ" />
        <StatCard label="Đã trả NCC" value={money(finance.supplierPaid)} />
        <StatCard label="Còn phải trả NCC" value={money(finance.supplierDue)} tone={finance.supplierDue > 0.5 ? "warn" : "good"} hint={nextDeposit ? `hạn cọc gần nhất ${fmtDate(nextDeposit.depositDue)}` : undefined} />
        <StatCard label="Guide còn giữ" value={money(guideHeld)} tone={guideHeld > 0 ? "warn" : undefined} info="Tạm ứng guide chưa hoàn ứng / quyết toán" />
      </div>

      {b.opsStatus === "NOT_SENT" && <p className="text-sm text-muted-foreground">Chưa gửi điều hành — nhà cung cấp và giá vốn do điều hành nhập ở Phiếu điều tour sau khi nhận booking.</p>}

      <Card className="gap-3">
        <CardHeader>
          <CardTitle>Công nợ nhà cung cấp<InfoTip>Giá vốn từng dịch vụ (điều hành nhập ở Phiếu điều tour), số đã trả và còn nợ. Trả gộp nhiều booking: Tài chính › Thu chi.</InfoTip></CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto px-0">
          {groups.length === 0 ? (
            <p className="px-6 text-sm text-muted-foreground">
              Chưa có dịch vụ có giá vốn.{b.opsStatus !== "NOT_SENT" && <> Điều hành nhập ở <Link href={bookingUrl(b, "ops")} className="underline">Phiếu điều tour</Link>.</>}
            </p>
          ) : (
            <Table className="min-w-[34rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Dịch vụ</TableHead>
                  <TableHead>Tình trạng</TableHead>
                  <TableHead className="text-right">Thành tiền</TableHead>
                  <TableHead className="text-right">Đã trả</TableHead>
                  <TableHead className="text-right">Còn nợ</TableHead>
                  <TableHead className="pr-6"><span className="sr-only">Thao tác</span></TableHead>
                </TableRow>
              </TableHeader>
              {groups.map((g) => (
                <TableBody key={g.key} className="border-b last:border-b-0">
                  {/* NCC chỉ có 1 dịch vụ: gộp thành 1 dòng, không lặp số */}
                  {g.rows.length > 1 && <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableCell colSpan={2} className="pl-6 font-medium">{g.supplierName}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{money(g.amt)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(g.paid)}</TableCell>
                    <TableCell className={cn("text-right font-medium tabular-nums", g.amt - g.paid > 0.5 ? "text-amber-700 dark:text-amber-300" : "text-emerald-700")}>{money(Math.max(0, g.amt - g.paid))}</TableCell>
                    <TableCell className="pr-6" />
                  </TableRow>}
                  {g.rows.map(({ s, amt, paid }) => (
                    <TableRow key={s.id}>
                      <TableCell className="min-w-48 pl-6 whitespace-normal">
                        {g.rows.length === 1 && <div className="font-medium">{g.supplierName}</div>}
                        {!(g.rows.length === 1 && s.description === g.supplierName) && <div>{s.description}</div>}
                        <div className="text-xs text-muted-foreground">{[s.date && `${fmtDate(s.date)}${s.checkOut ? ` → ${fmtDate(s.checkOut)}` : ""}`, s.bookingRef && `Code ${s.bookingRef}`].filter(Boolean).join(" · ")}</div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <ServiceStatusBadge s={s.status} />
                        {s.depositDue && paid < amt && <div className={cn("text-xs", s.depositDue <= today ? "text-rose-700" : "text-muted-foreground")}>hạn cọc {fmtDate(s.depositDue)}</div>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(amt)}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", paid >= amt && amt > 0 && "text-emerald-700")}>{money(paid)}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", g.rows.length === 1 && amt - paid > 0.5 && "font-medium text-amber-700")}>{amt - paid > 0.5 ? money(amt - paid) : "—"}</TableCell>
                      <TableCell className="pr-6 text-right whitespace-nowrap">
                        {!canManageFinance(user) && canPay && paid < amt && (() => {
                          const st = serviceRequestState(s.id, pr.requests, pr.lines);
                          return st && st.status !== "PAID"
                            ? <span className={cn("text-xs", st.status === "REJECTED" ? "text-rose-700" : "text-amber-700")} title={st.reason}>{PAY_REQ_STATUS_LABEL[st.status]}</span>
                            : <Button asChild size="sm" variant="ghost"><Link href={`/operations/payables?open=${encodeURIComponent(payeeKey(s) ?? `name:${supplierKey(s.supplierName ?? "") || "unknown"}`)}`}>Đề nghị TT</Link></Button>;
                        })()}
                        {canManageFinance(user) && paid < amt && (
                          <PaySupplierDialog bookingId={b.id} serviceId={s.id} due={amt - paid} today={today} funds={funds} methods={d.settings.paymentMethods} bankUnverified={!!s.supplierId && bankUnverified(payGuard?.banksOf.get(s.supplierId) ?? [])} />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              ))}
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={2} className="pl-6">Cộng</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{money(groups.reduce((t, g) => t + g.amt, 0))}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(groups.reduce((t, g) => t + g.paid, 0))}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{money(groups.reduce((t, g) => t + Math.max(0, g.amt - g.paid), 0))}</TableCell>
                  <TableCell className="pr-6" />
                </TableRow>
              </TableFooter>
            </Table>
          )}
        </CardContent>
      </Card>

      <SupplierTxnsCard d={d} b={b} user={user} canPay={canPay} funds={funds} today={today} payReqs={pr} />
    </div>
  );
}
