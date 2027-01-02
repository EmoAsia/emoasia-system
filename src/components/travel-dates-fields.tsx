"use client";

import { useRef, useState } from "react";
import { Field } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { addDays, diffDays } from "@/lib/domain/dates";

/** Ngày về = ngày đến + số ngày − 1 (khi biết cả hai) */
export function travelEnd(start: string, days: string | number): string {
  const n = Number(days);
  return /^\d{4}-\d{2}-\d{2}$/.test(start) && Number.isInteger(n) && n > 0 ? addDays(start, n - 1) : "";
}

/**
 * Thời gian chuyến đi của request: Khoảng thời gian (khách ghi, tự do) · Số ngày · Ngày đến · Ngày về.
 * Ngày về không lưu riêng: tự tính từ ngày đến + số ngày; chọn ngày về → tính lại số ngày.
 */
export function TravelDatesFields({
  idPrefix = "",
  start,
  setStart,
  days,
  setDays,
  defaultText,
  errors = {},
  className,
  tint,
  onText,
}: {
  idPrefix?: string;
  start: string;
  setStart: (v: string) => void;
  days: string;
  setDays: (v: string) => void;
  defaultText?: string;
  errors?: Record<string, string | undefined>;
  /** Lớp của khối 2×2 (vd. sm:col-span-2 trong form 2 cột) */
  className?: string;
  /** Lớp thêm cho ô `travelDateText` | `days` | `travelStart` (vd. nền ô AI vừa điền) */
  tint?: (k: string) => string | undefined;
  onText?: (v: string) => void;
}) {
  const id = (s: string) => `${idPrefix}${s}`;
  const end = travelEnd(start, days);
  const pickEnd = (v: string) => {
    if (!v || !start || v < start) return;
    setDays(String(diffDays(start, v) + 1));
  };
  return (
    <div className={cn("grid grid-cols-2 gap-x-4 gap-y-4 [&>*]:min-w-0", className)}>
      <Field label="Khoảng thời gian" htmlFor={id("travelDateText")} info="Khách ghi thế nào chép thế đó khi chưa rõ ngày, vd. mid-May, April 19 to 25">
        <Input id={id("travelDateText")} name="travelDateText" defaultValue={defaultText} placeholder="mid-May…" className={tint?.("travelDateText")} onChange={(ev) => onText?.(ev.target.value)} />
      </Field>
      <Field label="Số ngày" htmlFor={id("days")} error={errors.days}>
        <Input id={id("days")} name="days" inputMode="numeric" className={tint?.("days")} value={days} onChange={(ev) => setDays(ev.target.value.replace(/\D/g, ""))} />
      </Field>
      <Field label="Ngày đến" htmlFor={id("travelStart")} error={errors.travelStart}>
        <Input id={id("travelStart")} name="travelStart" type="date" className={tint?.("travelStart")} value={start} onChange={(ev) => setStart(ev.target.value)} />
      </Field>
      <Field label="Ngày về" htmlFor={id("travelEnd")} info="Tự tính từ ngày đến + số ngày. Chọn ngày về thì số ngày tính lại">
        <Input id={id("travelEnd")} type="date" value={end} min={start || undefined} disabled={!start} onChange={(ev) => pickEnd(ev.target.value)} />
      </Field>
    </div>
  );
}

/** Số ngày của booking = ngày về − ngày đến + 1 */
export function tripDays(start: string, end: string): number | undefined {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  return re.test(start) && re.test(end) && end >= start ? diffDays(start, end) + 1 : undefined;
}

/**
 * Ngày đến / Ngày về của booking (lưu cả hai) + Số ngày. Đổi ngày đến thì ngày về chạy theo, giữ số ngày (dời cả tour là việc
 * thường gặp nhất); đổi ngày về hoặc số ngày thì tour dài / ngắn lại.
 */
export function BookingDatesFields({
  idPrefix = "",
  start,
  setStart,
  end,
  setEnd,
  errors = {},
  required = false,
  readOnly,
}: {
  readOnly?: boolean;
  idPrefix?: string;
  start: string;
  setStart: (v: string) => void;
  end: string;
  setEnd: (v: string) => void;
  errors?: Record<string, string | undefined>;
  required?: boolean;
}) {
  const id = (s: string) => `${idPrefix}${s}`;
  const n = tripDays(start, end);
  // Ô ngày đến có lúc trống khi đang gõ lại → nhớ số ngày gần nhất
  const last = useRef(n);
  if (n) last.current = n;
  const [typing, setTyping] = useState<string>();
  const star = required ? " *" : "";
  const pickStart = (v: string) => {
    setStart(v);
    const e = last.current ? travelEnd(v, last.current) : "";
    if (e) setEnd(e);
  };
  const pickDays = (v: string) => {
    setTyping(v);
    const e = travelEnd(start, v);
    if (e) setEnd(e);
  };
  return (
    <>
      <Field label={`Ngày đến${star}`} htmlFor={id("startDate")} error={errors.startDate}>
        <Input id={id("startDate")} name="startDate" type="date" readOnly={readOnly} value={start} onChange={(ev) => pickStart(ev.target.value)} />
      </Field>
      <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-4">
        <Field label={`Ngày về${star}`} htmlFor={id("endDate")} error={errors.endDate} className="min-w-0">
          <Input id={id("endDate")} name="endDate" type="date" readOnly={readOnly} value={end} min={start || undefined} onChange={(ev) => setEnd(ev.target.value)} />
        </Field>
        <Field label="Số ngày" htmlFor={id("tripDays")}>
          <Input
            id={id("tripDays")} value={typing ?? n ?? ""} placeholder="—" inputMode="numeric" maxLength={2} disabled={!start} className="tabular-nums"
            onChange={(ev) => pickDays(ev.target.value.replace(/\D/g, ""))} onBlur={() => setTyping(undefined)}
          />
        </Field>
      </div>
    </>
  );
}
