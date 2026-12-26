"use client";

import { CalendarClock, Check } from "lucide-react";
import { confirmHold, extendHold } from "@/app/actions/booking-hold";
import { ActionDialog } from "@/components/action-dialog";
import { Field } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { defaultHold } from "@/lib/domain/booking-state";
import { fmtDate } from "@/lib/domain/dates";

/** Booking đang giữ chỗ: chốt khi khách chưa cọc */
export function ConfirmHoldButton({ id, today, sent, variant }: { id: string; today: string; /** Đã gửi điều hành */ sent: boolean; variant?: "outline" }) {
  return (
    <ActionDialog
      trigger={<Button size="sm" variant={variant}><Check /> Chốt</Button>}
      title="Chốt booking"
      info="Khách trả tiền và Kế toán xác nhận thì booking tự chốt, không cần bấm."
      action={confirmHold.bind(null, id)}
      submitLabel="Chốt booking"
      successMessage="Đã chốt booking"
    >
      {() => (
        <ul className="list-disc space-y-1 rounded-lg bg-muted/60 py-2.5 pr-3 pl-7 text-sm">
          <li>Ngày chốt {fmtDate(today)}, booking tính vào doanh số tháng này.</li>
          <li>Request gốc chuyển sang Đã chốt{sent && ", điều hành được báo giữ các dịch vụ đã đặt"}.</li>
          <li>Khách chưa trả tiền: booking ở tình trạng Chưa cọc.</li>
        </ul>
      )}
    </ActionDialog>
  );
}

export const ExtendHoldItem = ({ onSelect }: { onSelect: () => void }) => <DropdownMenuItem onSelect={onSelect}><CalendarClock /> Gia hạn giữ chỗ</DropdownMenuItem>;

export function ExtendHoldDialog({ id, until, start, today, ...ctl }: { id: string; until: string; start: string; today: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <ActionDialog {...ctl} title="Gia hạn giữ chỗ" action={extendHold.bind(null, id)} submitLabel="Lưu" successMessage="Đã đổi hạn giữ chỗ">
      {(e) => (
        <Field label="Giữ chỗ tới ngày *" htmlFor="holdUntil" error={e.holdUntil} info="Điều hành được báo; hẹn follow-up của request và hạn cọc trên invoice nháp dời theo.">
          <Input id="holdUntil" name="holdUntil" type="date" min={today} max={start} defaultValue={until > today ? until : defaultHold(today, start)} required />
        </Field>
      )}
    </ActionDialog>
  );
}
