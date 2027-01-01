import { Button } from "@/components/ui/button";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { LINE_BOX, Pill } from "@/components/lean";
import { StatCard } from "@/components/stat-card";
import { ServiceStatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CoreDB as DB } from "@/lib/data/repo";
import { fundOptionsOf, payFunds, prepaidFunds } from "@/lib/data/funds";
import { supplierOverpaid } from "@/lib/domain/supplier-ledger";
import { SettleDialog, UnsettleButton } from "./settle-tour";
import { SupplierRefundList } from "./supplier-refunds";
import { supplierExtras } from "@/lib/data/suppliers";
import { settleSummary } from "@/lib/data/tour-settle";
import { fmtDate, vnDay } from "@/lib/domain/dates";
import { isClosed } from "@/lib/domain/finance/reports";
import { countsAsSupplierCost, serviceAmount, type BookingFinance } from "@/lib/domain/finance";
import { guideAdvances, guideCover, isUnsettled } from "@/lib/domain/finance/guide";
import { groupBySupplier } from "@/lib/domain/ops";
import { bankUnverified } from "@/lib/domain/supplier-alerts";
import type { Booking, OpsService, User } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { canManageFinance, canOperateBooking } from "@/lib/rbac";
import { bookingUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { PaySupplierDialog } from "../bookings/[id]/ops/ops-actions";
import { SupplierTxnsCard } from "../bookings/[id]/ops/supplier-txns-card";
import { payRequestsData } from "@/lib/data/payment-requests";
import { PAY_REQ_STATUS_LABEL, requestedByService, serviceRequestState } from "@/lib/domain/payment-request";
import { depositMet, missingPayee, payeeKey, supplierKey } from "@/lib/domain/suppliers";

/**
 * Tài chính › Chi của booking: công nợ NCC theo từng nhà cung cấp (giá vốn, đã trả, còn nợ, nút trả),
 * rồi lịch sử trả NCC & tạm ứng guide. Giá vốn / NCC do điều hành nhập ở Phiếu điều tour.
 * Trả NCC: điều hành phụ trách + Kế toán / Quản lý (giống Phiếu điều tour).
 */
export async function CostsPanel({ d, b, user, finance, today }: { d: DB; b: Booking; user: User; finance: BookingFinance; today: string }) {
  const canPay = canOperateBooking(user, b) || canManageFinance(user);
  const funds = canPay ? fundOptionsOf(d, user) : undefined;
  const payGuard = canPay ? await supplierExtras() : undefined;
  const pr = await payRequestsData();
  const services = d.services.filter((s) => s.bookingId === b.id);
  const paidBySvc = new Map<string, number>();
  for (const p of d.supplierPayments) paidBySvc.set(p.opsServiceId, (paidBySvc.get(p.opsServiceId) ?? 0) + p.amount);
  const prepaid = prepaidFunds(d), cover = guideCover(d), asked = requestedByService(pr.requests, pr.lines);
  const groups = groupBySupplier(services)
    .map((g) => {
      const rows = g.services
        .map((s) => ({ s, amt: serviceAmount(s), paid: paidBySvc.get(s.id) ?? 0, covered: cover.get(s.id) ?? 0 }))
        .map((x) => ({ ...x, open: countsAsSupplierCost(x.s, b) ? Math.max(0, x.amt - x.paid - x.covered) : 0 }))
        .filter((x) => x.amt > 0 || x.paid > 0)
        .sort((a, c) => (a.s.date ?? "9").localeCompare(c.s.date ?? "9"));
      const amt = rows.reduce((t, x) => t + x.amt, 0);
      const paid = rows.reduce((t, x) => t + x.paid, 0);
      return { ...g, rows, amt, paid, due: rows.reduce((t, x) => t + x.open, 0) };
    })
    .filter((g) => g.rows.length > 0)
    // Còn nợ nhiều lên trước
    .sort((a, c) => c.due - a.due);
  const held = guideAdvances(d.finTxns.filter((t) => t.bookingId === b.id)).filter(isUnsettled);
  const guideHeld = held.reduce((t, g) => t + Math.max(0, g.outstanding), 0), guideOwed = held.reduce((t, g) => t + Math.max(0, -g.outstanding), 0);
  const over = supplierOverpaid(services, d.supplierPayments, [b]);
  const deposit = new Map(d.suppliers.map((x) => [x.id, x.depositPct]));
  const depositOpen = (s: OpsService) => !!s.depositDue && countsAsSupplierCost(s, b) && !depositMet(serviceAmount(s), paidBySvc.get(s.id) ?? 0, deposit.get(s.supplierId ?? ""));
  const nextDeposit = services
    .filter(depositOpen)
    .sort((a, c) => a.depositDue!.localeCompare(c.depositDue!))[0];

  const settle = isClosed(b) && canManageFinance(user) ? settleSummary(d, b, today) : undefined;
  const moved = settle?.wasProfit !== undefined && Math.abs(settle.profit - settle.wasProfit) > 0.5;

  return (
    <div className="@container space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 @3xl:grid-cols-4">
        <StatCard label="Tổng chi phí" value={money(finance.cost)} info="Không tính dịch vụ huỷ; gồm phí ngân hàng, chi khác gắn booking" hint={finance.extraCost ? `chi khác ${money(finance.extraCost)}` : undefined} />
        <StatCard label="Đã trả NCC" value={money(finance.supplierPaid)} />
        <StatCard label="Còn phải trả NCC" info={guideHeld > 0 ? "Không gồm phần đã nằm trong tiền guide đang giữ" : undefined} value={money(finance.supplierDue)} tone={finance.supplierDue > 0.5 ? "warn" : "good"} hint={nextDeposit ? `hạn cọc gần nhất ${fmtDate(nextDeposit.depositDue)}` : undefined} />
        <StatCard label={guideOwed > guideHeld ? "Công ty nợ guide" : "Guide còn giữ"} value={money(Math.max(guideHeld, guideOwed))} tone={guideHeld + guideOwed > 0 ? "warn" : undefined} info="Tạm ứng + thu hộ khách − đã quyết toán − đã hoàn ứng" />
      </div>

      {b.opsStatus === "NOT_SENT" && <p className={cn(LINE_BOX, "text-sm text-muted-foreground")}>Chưa gửi điều hành — nhà cung cấp và giá vốn do điều hành nhập ở Phiếu điều tour sau khi nhận booking.</p>}

      {settle && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm sm:px-5">
          <Pill tone={settle.settled ? "green" : "blue"}>{settle.settled ? "Đã quyết toán" : "Chờ quyết toán"}</Pill>
          <span className="min-w-0 flex-1 text-muted-foreground max-sm:order-last max-sm:basis-full">
            {settle.settled ? [fmtDate(vnDay(b.settledAt!)), d.users.find((u) => u.id === b.settledById)?.name].filter(Boolean).join(" · ") : settle.issues.join(" · ") || "Đủ tiền, đủ hoá đơn"}
            {moved && <span className="block text-amber-700">Lãi tính lại {money(settle.profit)}, đang chốt {money(settle.wasProfit)}</span>}
          </span>
          {(!settle.settled || moved) && <SettleDialog s={settle} variant={settle.issues.length ? "outline" : "default"} />}
          {settle.settled && <UnsettleButton id={b.id} />}
        </div>
      )}

      <SupplierRefundList d={d} user={user} rows={over} funds={funds} today={today} />

      <Card className="gap-3">
        <CardHeader>
          <CardTitle>Công nợ nhà cung cấp<InfoTip>Giá vốn từng dịch vụ (điều hành nhập ở Phiếu điều tour), số đã trả và còn nợ. Trả gộp nhiều booking: Trả nhà cung cấp.</InfoTip></CardTitle>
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
                    <TableCell className={cn("text-right font-medium tabular-nums", g.due > 0.5 ? "text-amber-700 dark:text-amber-300" : "text-emerald-700")}>{money(g.due)}</TableCell>
                    <TableCell className="pr-6" />
                  </TableRow>}
                  {g.rows.map(({ s, amt, paid, covered, open }) => (
                    <TableRow key={s.id}>
                      <TableCell className="min-w-48 pl-6 whitespace-normal">
                        {g.rows.length === 1 && <div className="font-medium">{g.supplierName}</div>}
                        {!(g.rows.length === 1 && s.description === g.supplierName) && <div>{s.description}</div>}
                        <div className="text-xs text-muted-foreground">{[s.date && `${fmtDate(s.date)}${s.checkOut ? ` → ${fmtDate(s.checkOut)}` : ""}`, s.bookingRef && `Code ${s.bookingRef}`].filter(Boolean).join(" · ")}</div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <ServiceStatusBadge s={s.status} />
                        {depositOpen(s) && <div className={cn("text-xs", s.depositDue! <= today ? "text-rose-700" : "text-muted-foreground")}>hạn cọc {fmtDate(s.depositDue)}</div>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(amt)}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", paid >= amt && amt > 0 && "text-emerald-700")}>{money(paid)}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", g.rows.length === 1 && open > 0.5 && "font-medium text-amber-700")}>{open > 0.5 ? money(open) : "—"}{covered > 0.5 && <div className="text-xs font-normal text-muted-foreground">guide giữ {money(covered)}</div>}</TableCell>
                      <TableCell className="pr-6 text-right whitespace-nowrap">
                        {canPay && open > 0.5 && !missingPayee(s) && (() => {
                          const st = serviceRequestState(s.id, pr.requests, pr.lines), left = open - (asked.get(s.id) ?? 0);
                          const direct = canManageFinance(user);
                          return (
                            <>
                              {st && st.status !== "PAID" && (direct && st.status !== "REJECTED"
                                ? <Link href={`/cash?tab=${st.status === "PENDING" ? "order" : "bank"}`} className="text-xs text-amber-700 hover:underline">{PAY_REQ_STATUS_LABEL[st.status]}</Link>
                                : <span className={cn("text-xs", st.status === "REJECTED" ? "text-rose-700" : "text-amber-700")} title={st.reason}>{PAY_REQ_STATUS_LABEL[st.status]}</span>)}
                              {!direct && (!st || st.status === "PAID") && <Button asChild size="sm" variant="ghost"><Link href={`/operations/payables?open=${encodeURIComponent(payeeKey(s) ?? `name:${supplierKey(s.supplierName ?? "") || "unknown"}`)}`}>Đề nghị TT</Link></Button>}
                              {direct && left > 0.5 && <PaySupplierDialog bookingId={b.id} serviceId={s.id} due={left} today={today} funds={payFunds(funds, prepaid, s.supplierId)} methods={d.settings.paymentMethods} bankUnverified={!!s.supplierId && bankUnverified(payGuard?.banksOf.get(s.supplierId) ?? [])} />}
                            </>
                          );
                        })()}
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
                  <TableCell className="text-right font-semibold tabular-nums">{money(groups.reduce((t, g) => t + g.due, 0))}</TableCell>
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
