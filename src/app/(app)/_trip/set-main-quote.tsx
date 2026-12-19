"use client";

import { Star } from "lucide-react";
import { ActionDialog } from "@/components/action-dialog";
import { Button } from "@/components/ui/button";
import { setMainQuoteForm } from "@/app/actions/quotes";
import { moneyCur } from "@/lib/format";

type Prices = { landTourVN: number; landTourIntl: number; airfare: number };

/** Đặt 1 bản của booking làm chương trình chính; tuỳ chọn cập nhật giá bán / sinh phiếu điều tour theo bản này */
export function SetMainQuoteDialog({ quoteId, revision, current, next, currency, canPrice, form, locks, compact }: {
  quoteId: string;
  revision: number;
  current: Prices;
  next?: Prices;
  /** Tiền tệ giá bán của booking (current / next đã theo tiền tệ này) */
  currency?: "VND" | "USD";
  canPrice: boolean;
  /** Booking form sẽ đổi ra sao nếu cập nhật theo bản này (bản tính từ danh mục) */
  form?: { added: number; changed: number; removed: number };
  /** Bản nháp → đặt làm chính sẽ khoá */
  locks: boolean;
  /** Nút nhỏ trong dải thông báo */
  compact?: boolean;
}) {
  const total = (p: Prices) => p.landTourVN + p.landTourIntl + p.airfare;
  const priceDiff = next && total(next) !== total(current);
  return (
    <ActionDialog
      trigger={<Button size="sm" variant={compact ? "ghost" : "outline"} className={compact ? "h-7" : undefined}><Star /> Dùng RV{revision} làm revision chính</Button>}
      title={`Dùng RV${revision} làm revision chính?`}
      info="Revision chính là lịch trình điều hành làm theo (phiếu guide, voucher, checklist bàn giao). Giá bán và invoice không tự đổi — chỉ cập nhật phần bạn tick. Booking form đổi như sales sửa tay: điều hành chỉ nhận khi bấm Gửi cập nhật."
      description={locks ? "Bản nháp sẽ bị khoá; muốn sửa tiếp thì tạo RV mới." : undefined}
      action={setMainQuoteForm.bind(null, quoteId)}
      submitLabel="Dùng làm revision chính"
      successMessage={`Đã đặt RV${revision} làm revision chính`}
    >
      {() => (
        <div className="space-y-3 text-sm">
          {next && (
            <label className="flex items-start gap-2">
              <input type="checkbox" name="price" value="1" disabled={!canPrice || !priceDiff} className="mt-0.5 size-4 accent-primary" />
              <span>
                Cập nhật giá bán theo bản này: {moneyCur(total(current), currency)} → <b>{moneyCur(total(next), currency)}</b>
                {!priceDiff && <span className="text-muted-foreground"> (không đổi)</span>}
                {priceDiff && !canPrice && <span className="block text-xs text-muted-foreground">Đã gửi điều hành — chỉ quản lý sửa được giá bán</span>}
              </span>
            </label>
          )}
          {form && (
            <label className="flex items-start gap-2">
              <input type="checkbox" name="services" value="1" defaultChecked={form.added + form.changed + form.removed > 0} disabled={form.added + form.changed + form.removed === 0} className="mt-0.5 size-4 accent-primary" />
              <span>
                Cập nhật Booking form theo bản này:{" "}
                {form.added + form.changed + form.removed === 0
                  ? <span className="text-muted-foreground">không đổi</span>
                  : <b>{[form.added && `${form.added} thêm`, form.changed && `${form.changed} đổi`, form.removed && `${form.removed} bỏ`].filter(Boolean).join(" · ")}</b>}
              </span>
            </label>
          )}
        </div>
      )}
    </ActionDialog>
  );
}
