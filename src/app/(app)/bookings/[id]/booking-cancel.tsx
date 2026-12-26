"use client";

import { useState } from "react";
import { Ban, Ellipsis, Pencil, RotateCcw } from "lucide-react";
import { cancelBooking, restoreBooking } from "@/app/actions/booking-cancel";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ExtendHoldDialog, ExtendHoldItem } from "./booking-hold";
import { Textarea } from "@/components/ui/textarea";
import { CANCEL_REASON_LABEL } from "@/lib/domain/booking-state";
import { CANCEL_REASONS, type BookingCurrency, type CancelReason } from "@/lib/domain/types";
import { moneyCur } from "@/lib/format";

export interface CancelInfo {
  id: string;
  currency: BookingCurrency;
  cancelled: boolean;
  /** Khách đã trả (gồm khoản chờ Kế toán xác nhận), theo tiền tệ booking */
  received: number;
  /** Chưa huỷ: dịch vụ điều hành phải huỷ với NCC / dịch vụ chưa đặt (huỷ luôn). Đã huỷ: dịch vụ khôi phục về Chưa đặt */
  ask: number;
  drop: number;
  rebook: number;
  /** Phí NCC dự kiến của các dịch vụ phải huỷ, theo chính sách NCC (VND); `unknown` = số dịch vụ NCC chưa có chính sách */
  supplierFee: { total: number; known: number; unknown: number };
  reason?: CancelReason;
  note?: string;
  fee?: number;
  /** Đang giữ chỗ: hạn giữ, ngày đến, có request gốc */
  hold?: { until: string; start: string; today: string; request: boolean };
}

/** Menu ⋯ đầu trang booking: Gia hạn giữ chỗ, Huỷ, hoặc Sửa phí huỷ / Khôi phục khi đã huỷ */
export function BookingMoreMenu({ c }: { c: CancelInfo }) {
  const [open, setOpen] = useState<"cancel" | "restore" | "extend" | null>(null);
  const bind = (k: "cancel" | "restore" | "extend") => ({ open: open === k, onOpenChange: (o: boolean) => setOpen(o ? k : null) });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label="Thao tác khác"><Ellipsis /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {c.cancelled ? (
            <>
              <DropdownMenuItem onSelect={() => setOpen("cancel")}><Pencil /> Lý do & phí huỷ</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setOpen("restore")}><RotateCcw /> Khôi phục booking</DropdownMenuItem>
            </>
          ) : (
            <>
              {c.hold && <ExtendHoldItem onSelect={() => setOpen("extend")} />}
              <DropdownMenuItem variant="destructive" onSelect={() => setOpen("cancel")}><Ban /> Huỷ booking</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <CancelDialog c={c} {...bind("cancel")} />
      <RestoreDialog c={c} {...bind("restore")} />
      {c.hold && <ExtendHoldDialog id={c.id} until={c.hold.until} start={c.hold.start} today={c.hold.today} {...bind("extend")} />}
    </>
  );
}

type Ctl = { open: boolean; onOpenChange: (o: boolean) => void };

function CancelDialog({ c, ...ctl }: { c: CancelInfo } & Ctl) {
  const after = [
    c.ask > 0 && `${c.ask} dịch vụ đã gửi / đã đặt chuyển sang Cần huỷ, điều hành được báo để huỷ với NCC`,
    c.supplierFee.known > 0 && `Phí huỷ NCC dự kiến ${moneyCur(c.supplierFee.total, "VND")} theo chính sách của ${c.supplierFee.known} dịch vụ${c.supplierFee.unknown ? `, ${c.supplierFee.unknown} dịch vụ NCC chưa có chính sách` : ""}`,
    c.drop > 0 && `${c.drop} dịch vụ chưa đặt huỷ luôn`,
    "Đề nghị thanh toán chờ lập lệnh được rút lại, Kế toán được báo",
    "Link gửi khách (chương trình, invoice, voucher) báo đã huỷ",
    c.hold?.request && "Request trở lại đang theo dõi, hẹn follow-up hôm nay; khách thôi hẳn thì đóng request",
  ].filter((x): x is string => !!x);
  return (
    <ActionDialog
      {...ctl}
      title={c.cancelled ? "Lý do & phí huỷ" : "Huỷ booking"}
      action={cancelBooking.bind(null, c.id)}
      submitLabel={c.cancelled ? "Lưu" : "Huỷ booking"}
      successMessage={c.cancelled ? "Đã lưu" : "Đã huỷ booking"}
    >
      {(e) => (
        <>
          {!c.cancelled && <ul className="list-disc space-y-1 rounded-lg bg-muted/60 py-2.5 pr-3 pl-7 text-sm">{after.map((x) => <li key={x}>{x}</li>)}</ul>}
          <Field label="Lý do *" htmlFor="reason" error={e.reason}>
            <NativeSelect id="reason" name="reason" defaultValue={c.reason ?? ""} required>
              <option value="" disabled>Chọn lý do</option>
              {CANCEL_REASONS.map((r) => <option key={r} value={r}>{CANCEL_REASON_LABEL[r]}</option>)}
            </NativeSelect>
          </Field>
          <FeeField c={c} error={e.fee} />
          <Field label="Ghi chú" htmlFor="note"><Textarea id="note" name="note" rows={2} defaultValue={c.note} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

function FeeField({ c, error }: { c: CancelInfo; error?: string }) {
  const [fee, setFee] = useState(String(Math.round(c.fee ?? c.received)));
  if (c.received <= 0) return <><input type="hidden" name="fee" value="0" /><p className="text-sm text-muted-foreground">Khách chưa trả tiền.{error && <span className="text-destructive"> {error}</span>}</p></>;
  const refund = c.received - (Number(fee) || 0);
  return (
    <Field label={`Phí huỷ khách chịu (${c.currency})`} htmlFor="fee" error={error}
      info="Phần tiền công ty giữ lại, tính là doanh thu của booking huỷ. Phần còn lại phải hoàn khách."
      hint={<>Khách đã trả {moneyCur(c.received, c.currency)} · {refund >= 1 ? <b className="text-foreground">phải hoàn {moneyCur(refund, c.currency)}</b> : refund > -1 ? "giữ hết, không hoàn" : <span className="text-destructive">vượt số khách đã trả</span>}</>}>
      <MoneyInput id="fee" name="fee" value={fee} onChange={setFee} />
    </Field>
  );
}

function RestoreDialog({ c, ...ctl }: { c: CancelInfo } & Ctl) {
  return (
    <ActionDialog {...ctl} title="Khôi phục booking" action={restoreBooking.bind(null, c.id)} submitLabel="Khôi phục" successMessage="Đã khôi phục booking">
      {() => (
        <ul className="list-disc space-y-1 rounded-lg bg-muted/60 py-2.5 pr-3 pl-7 text-sm">
          <li>Booking chạy lại với giá bán, ngày tour như trước; lý do và phí huỷ bị xoá.</li>
          {c.rebook > 0 && <li>{c.rebook} dịch vụ đã huỷ với NCC trở về Chưa đặt, điều hành phải đặt lại.</li>}
          <li>Đề nghị thanh toán đã rút không tự gửi lại.</li>
        </ul>
      )}
    </ActionDialog>
  );
}
