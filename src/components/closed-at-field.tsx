"use client";

import { useState } from "react";
import { Field } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { Input } from "@/components/ui/input";
import { defaultHold } from "@/lib/domain/booking-state";

/** Tạo booking: ngày chốt, hoặc tick Giữ chỗ (tắt sẵn) thì thay bằng hạn giữ. Chung cho tạo từ request và tạo tay */
export function ClosedAtField({ idPrefix = "", today, start, errors }: { idPrefix?: string; today: string; /** Ngày đến: hạn giữ không sau ngày này */ start?: string; errors: Record<string, string | undefined> }) {
  const [hold, setHold] = useState(false);
  const id = `${idPrefix}${hold ? "holdUntil" : "closedAt"}`;
  return (
    <div className="space-y-2">
      {hold ? (
        <Field label="Giữ chỗ tới ngày *" htmlFor={id} error={errors.holdUntil}>
          <input type="hidden" name="closedAt" value={today} />
          <Input key={id} id={id} name="holdUntil" type="date" min={today} max={start || undefined} defaultValue={defaultHold(today, start)} required />
        </Field>
      ) : (
        <Field label="Ngày chốt *" htmlFor={id} error={errors.closedAt} info="Dùng để tính doanh thu KPI">
          <Input key={id} id={id} name="closedAt" type="date" defaultValue={today} />
        </Field>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={hold} onChange={(e) => setHold(e.target.checked)} className="size-4 accent-primary" />
        Giữ chỗ
        <InfoTip>Giữ phòng, tàu trước khi khách cọc: vẫn gửi điều hành và đặt nhà cung cấp, chưa tính vào doanh số, KPI, công nợ. Khách trả tiền (Kế toán xác nhận) thì tự thành booking chốt, hoặc bấm Chốt ở booking.</InfoTip>
      </label>
    </div>
  );
}
