"use client";

import { Star } from "lucide-react";
import { ActionDialog } from "@/components/action-dialog";
import { Button } from "@/components/ui/button";
import { setMainQuoteForm } from "@/app/actions/quotes";
import { money } from "@/lib/format";

type Prices = { landTourVN: number; landTourIntl: number; airfare: number };

/** Đặt 1 bản của booking làm chương trình chính; tuỳ chọn cập nhật giá bán / sinh phiếu điều tour theo bản này */
export function SetMainQuoteDialog({ quoteId, revision, current, next, canPrice, canServices, locks }: {
  quoteId: string;
  revision: number;
  current: Prices;
  next?: Prices;
  canPrice: boolean;
  /** Phiếu điều tour đang trống và bản tính từ danh mục */
  canServices: boolean;
  /** Bản nháp → đặt làm chính sẽ khoá */
  locks: boolean;
}) {
  const total = (p: Prices) => p.landTourVN + p.landTourIntl + p.airfare;
  const priceDiff = next && total(next) !== total(current);
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline"><Star /> Dùng làm revision chính</Button>}
      title={`Dùng RV${revision} làm revision chính?`}
      info="Revision chính là lịch trình điều hành làm theo (phiếu guide, voucher, checklist bàn giao). Giá bán, dịch vụ và invoice của booking không tự đổi — chỉ cập nhật phần bạn tick."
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
                Cập nhật giá bán theo bản này: {money(total(current))} → <b>{money(total(next))}</b>
                {!priceDiff && <span className="text-muted-foreground"> (không đổi)</span>}
                {priceDiff && !canPrice && <span className="block text-xs text-muted-foreground">Đã gửi điều hành — chỉ quản lý sửa được giá bán</span>}
              </span>
            </label>
          )}
          {canServices && (
            <label className="flex items-start gap-2">
              <input type="checkbox" name="services" value="1" defaultChecked className="mt-0.5 size-4 accent-primary" />
              <span>Thêm dịch vụ của bản này vào phiếu điều tour (đang trống)</span>
            </label>
          )}
        </div>
      )}
    </ActionDialog>
  );
}
