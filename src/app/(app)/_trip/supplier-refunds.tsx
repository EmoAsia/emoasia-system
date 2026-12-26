import Link from "next/link";
import { ListBox, Section } from "@/components/lean";
import type { FundOption } from "@/components/fund-select";
import type { CoreDB as DB } from "@/lib/data/repo";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import type { SupplierOver } from "@/lib/domain/supplier-ledger";
import type { User } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { canManageFinance, canOperateBooking } from "@/lib/rbac";
import { bookingUrl } from "@/lib/trip-nav";
import { SupplierRefundDialog } from "./refund-dialog";

/** NCC phải hoàn: đã trả nhiều hơn giá trị dịch vụ (huỷ, giảm giá, phí huỷ nhỏ hơn cọc). Dùng ở Chi của booking, Trả NCC, Công nợ */
export function SupplierRefundList({ d, user, rows, funds, today, showBooking }: { d: DB; user: User; rows: SupplierOver[]; funds?: FundOption[]; today: string; showBooking?: boolean }) {
  if (!rows.length) return null;
  const waiting = new Map<string, number>();
  for (const t of d.finTxns) if (t.kind === "SUPPLIER_REFUND" && t.opsServiceId && isAwaitingConfirm(t)) waiting.set(t.opsServiceId, (waiting.get(t.opsServiceId) ?? 0) + t.amount);
  return (
    <Section title="NCC phải hoàn" count={`${rows.length} khoản · ${money(rows.reduce((t, r) => t + r.over, 0))}đ`} info="Dịch vụ đã huỷ hoặc giảm giá sau khi trả tiền. NCC chuyển lại thì ghi vào quỹ; NCC giữ lại cho kỳ sau thì thành tiền trả trước, dùng khi trả đúng NCC đó.">
      <ListBox>
        {rows.map((r) => {
          const wait = waiting.get(r.service.id) ?? 0, left = r.over - wait;
          return (
            <div key={r.service.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2.5 text-sm first:border-t-0">
              <div className="min-w-0 flex-1 basis-56">
                <div className="font-medium">{r.supplierId ? <Link href={`/suppliers/${r.supplierId}?tab=payables`} className="hover:underline">{r.name}</Link> : r.name}</div>
                <div className="text-xs text-muted-foreground">
                  {showBooking && <><Link href={bookingUrl(r.booking, "costs")} className="font-mono hover:underline">{r.booking.bookingNo}</Link> {r.booking.customerName} · </>}
                  {r.service.description}{r.service.status === "CANCELLED" ? " · đã huỷ" : ""} · đã trả {money(r.paid)}
                </div>
                {wait > 0 && <div className="text-xs text-amber-700">{money(wait)}đ chờ kế toán xác nhận</div>}
              </div>
              <span className="font-medium text-amber-700 tabular-nums">{money(r.over)}</span>
              {left > 0.5 && (canOperateBooking(user, r.booking) || canManageFinance(user)) && (
                <SupplierRefundDialog serviceId={r.service.id} supplierName={r.name} description={r.service.description} over={left} canKeep={!!r.supplierId} needsConfirm={!canManageFinance(user)} funds={funds} methods={d.settings.paymentMethods} today={today} />
              )}
            </div>
          );
        })}
      </ListBox>
    </Section>
  );
}
