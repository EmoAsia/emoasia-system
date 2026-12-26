"use client";

import { CalendarPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { addStateHolidays, deleteHoliday, saveHoliday, saveHrRules } from "@/app/actions/hr-schedule";
import { ActionDialog, InlineActionForm } from "@/components/action-dialog";
import { confirmDialog } from "@/components/confirm-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { NumField } from "@/components/num-cell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtDate, fmtMonth } from "@/lib/domain/dates";
import { HOLIDAY_KIND_LABEL } from "@/lib/domain/transport";
import { SURCHARGES, leaveStartOf, ruleAt, shiftMonth, stateHolidays, type Holiday, type HrSettings } from "@/lib/hr/calendar";
import { useRun } from "../hr/hr-client";

const Head = ({ children, info }: { children: string; info: React.ReactNode }) => <h4 className="col-span-full mt-2 flex items-center border-b pb-1 text-sm font-semibold first:mt-0">{children}<InfoTip>{info}</InfoTip></h4>;

/** Quy định làm việc, phép năm, trả lương, thử việc: lưu theo tháng áp dụng nên số của tháng cũ không đổi */
export function HrRulesForm({ s, month }: { s: HrSettings; month: string }) {
  const next = shiftMonth(month, 1), r = ruleAt(s, next), start = leaveStartOf(s);
  const starts = [...new Set([start, ...Array.from({ length: 14 }, (_, i) => shiftMonth(month, 1 - i))])].sort().reverse();
  return (
    <InlineActionForm action={saveHrRules} submitLabel="Lưu quy định" className="max-w-3xl sm:grid-cols-2">
      {(e) => (
        <>
          <Head info="Công định mức = ngày thứ 2 – thứ 6 (gồm ngày lễ) + số thứ 7 phải làm. Số thứ 7 phải làm = thứ 7 của tháng không trùng lễ − số thứ 7 nghỉ; vào / nghỉ giữa tháng thì chia theo thời gian làm.">Thứ 7</Head>
          <Field label="Số thứ 7 nghỉ mỗi tháng" htmlFor="satOff" error={e.satOff}><NumField id="satOff" name="satOff" kind="INT" defaultValue={r.satOff} /></Field>
          <Field label="Công của 1 thứ 7" htmlFor="satWork" error={e.satWork}>
            <NativeSelect id="satWork" name="satWork" defaultValue={String(r.satWork)}><option value="1">1 công (cả ngày)</option><option value="0.5">0,5 công (buổi sáng)</option></NativeSelect>
          </Field>
          <Field label="Hạn đăng ký (ngày của tháng trước)" htmlFor="satDeadline" error={e.satDeadline} info="App nhắc trước hạn 3 ngày và đúng hạn. Chưa đăng ký thì app tự xếp khi vào tháng."><NumField id="satDeadline" name="satDeadline" kind="INT" defaultValue={r.satDeadline} /></Field>
          <Head info="Phép cộng theo tháng làm việc chính thức, chỉ dùng được phép đã cộng. Cuối năm phần chưa dùng tự chuyển hết sang năm sau.">Phép năm</Head>
          <Field label="Số ngày phép mỗi tháng" htmlFor="leavePerMonth" error={e.leavePerMonth}><NumField id="leavePerMonth" name="leavePerMonth" kind="NUM" defaultValue={r.leavePerMonth} /></Field>
          <Field label="Hạn dùng phép năm cũ" htmlFor="leaveExpiryMonth" error={e.leaveExpiryMonth}>
            <NativeSelect id="leaveExpiryMonth" name="leaveExpiryMonth" defaultValue={r.leaveExpiryMonth}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>Hết tháng {i + 1}</option>)}</NativeSelect>
          </Field>
          <Field label="Mốc tính phép tháng đầu (ngày)" htmlFor="leaveCutoff" error={e.leaveCutoff} info="Lên chính thức tới hết ngày này thì tháng đó được cộng phép, sau ngày này thì từ tháng kế"><NumField id="leaveCutoff" name="leaveCutoff" kind="INT" defaultValue={r.leaveCutoff} /></Field>
          <Field label="Thâm niên: thêm 1 ngày mỗi (năm)" htmlFor="seniorityYears" error={e.seniorityYears} info="Luật Lao động: đủ 5 năm thêm 1 ngày phép / năm. 0 = không cộng"><NumField id="seniorityYears" name="seniorityYears" kind="INT" defaultValue={r.seniorityYears} /></Field>
          <Field label="Bắt đầu tính phép từ" htmlFor="leaveStart" error={e.leaveStart} info="Tháng bắt đầu dùng app để tính phép. Phép còn từ trước nhập ở Nhân viên › ± Phép.">
            <NativeSelect id="leaveStart" name="leaveStart" defaultValue={start}>{starts.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}</NativeSelect>
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="probationLeave" defaultChecked={r.probationLeave} /> Cộng phép trong thời gian thử việc<InfoTip>Nghị định 145/2020, Điều 65: làm tiếp sau thử việc thì thời gian thử việc tính vào phép năm</InfoTip></label>
          <Head info="Người đi làm ngày lễ do Quản lý ghi ở Nghỉ phép & lịch làm việc">Làm ngày lễ</Head>
          <Field label="Trả thêm (% lương ngày)" htmlFor="holidayPct" error={e.holidayPct} info="Ngoài lương ngày lễ. Luật Lao động Điều 98: ít nhất 300%"><NumField id="holidayPct" name="holidayPct" kind="PCT" defaultValue={r.holidayPct} /></Field>
          <Head info="Ngày 1 app tự lập bảng lương nháp của tháng trước, còn nháp thì tính lại mỗi đêm. Rơi vào Chủ nhật, ngày lễ hoặc thứ 7 không ai ở Kế toán đi làm thì lùi về ngày làm việc liền trước.">Trả lương</Head>
          <Field label="Ngày trả lương (tháng sau)" htmlFor="payDay" error={e.payDay} info="Tới ngày này mà chưa đánh dấu đã trả thì nhắc Kế toán"><NumField id="payDay" name="payDay" kind="INT" defaultValue={r.payDay} /></Field>
          <Field label="Hạn chốt bảng lương (tháng sau)" htmlFor="closeDay" error={e.closeDay} info="Tới ngày này mà chưa chốt thì nhắc Quản lý"><NumField id="closeDay" name="closeDay" kind="INT" defaultValue={r.closeDay} /></Field>
          <Field label="Hoa hồng tour về sau khi nghỉ việc (%)" htmlFor="leaverPct" error={e.leaverPct} info="Tour đã chốt nhưng khách về sau ngày làm cuối của sales: trả bao nhiêu % hoa hồng. Ghi vào phụ lục hoa hồng, theo quy định của tháng nghỉ việc."><NumField id="leaverPct" name="leaverPct" kind="PCT" defaultValue={r.leaverPct} /></Field>
          <Head info="Điền sẵn khi thêm nhân viên, từng người sửa được ở hồ sơ. Đổi ở đây không đổi hồ sơ đã có.">Thử việc</Head>
          <Field label="Thời gian thử việc (ngày)" htmlFor="probationDays" error={e.probationDays} info="Tính cả ngày vào làm. Luật Lao động Điều 25: tối đa 60 ngày với vị trí cần trình độ cao đẳng trở lên, 180 ngày với quản lý doanh nghiệp. 0 = không thử việc"><NumField id="probationDays" name="probationDays" kind="INT" defaultValue={r.probationDays} /></Field>
          <Field label="Lương thử việc (%)" htmlFor="probationPct" error={e.probationPct} info="Luật Lao động Điều 26: ít nhất 85%"><NumField id="probationPct" name="probationPct" kind="PCT" defaultValue={r.probationPct} /></Field>
          <Field label="Áp dụng từ tháng" htmlFor="from" error={e.from} info="Mọi quy định ở trên. Số của các tháng trước giữ nguyên; ngày trả lương tính theo tháng trả" className="col-span-full border-t pt-3">
            <NativeSelect id="from" className="sm:w-[calc(50%-0.375rem)]" name="from" defaultValue={next}><option value={month}>{fmtMonth(month)} (tháng này)</option><option value={next}>{fmtMonth(next)}</option></NativeSelect>
          </Field>
        </>
      )}
    </InlineActionForm>
  );
}

export function HolidayDialog({ h }: { h?: Holiday }) {
  return (
    <ActionDialog
      trigger={h ? <Button size="icon" variant="ghost" className="size-7" aria-label={`Sửa ${h.name} ${fmtDate(h.dateFrom)}`}><Pencil /></Button> : <Button size="sm" variant="outline"><Plus /> Thêm</Button>}
      title={h ? `Sửa: ${h.name}` : "Thêm ngày lễ"} action={saveHoliday.bind(null, h?.id ?? null)} formClassName="sm:grid-cols-2"
      info="Ngày nghỉ bù thêm thành một dòng riêng. Đơn nghỉ và lịch thứ 7 chạm các ngày này được tính lại."
    >
      {(err) => (
        <>
          <Field htmlFor="ho-name" label="Tên" error={err.name} className="col-span-full"><Input id="ho-name" name="name" defaultValue={h?.name} required /></Field>
          <Field htmlFor="ho-from" label="Từ ngày" error={err.dateFrom}><Input id="ho-from" name="dateFrom" type="date" defaultValue={h?.dateFrom} required /></Field>
          <Field htmlFor="ho-to" label="Đến ngày" error={err.dateTo}><Input id="ho-to" name="dateTo" type="date" defaultValue={h?.dateTo} /></Field>
          <Field htmlFor="ho-surcharge" label="Phụ thu xe" error={err.surcharge}>
            <NativeSelect id="ho-surcharge" name="surcharge" defaultValue={h?.surcharge ?? ""}><option value="">Không</option>{SURCHARGES.map((k) => <option key={k} value={k}>{HOLIDAY_KIND_LABEL[k]}</option>)}</NativeSelect>
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="paid" defaultChecked={h?.paid ?? true} /> Nghỉ có lương</label>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteHolidayButton({ id, label }: { id: string; label: string }) {
  const { pending, run } = useRun();
  return <Button size="icon" variant="ghost" className="size-7" disabled={pending} aria-label={`Xoá ${label}`} onClick={() => confirmDialog(`Xoá ${label}? Đơn nghỉ trùng ngày này bị tính thêm ngày.`, "Xoá").then((ok) => { if (ok) run(() => deleteHoliday(id), "Đã xoá"); })}><Trash2 /></Button>;
}

/** Điền lịch lễ nhà nước của một năm, kèm nghỉ bù khi lễ rơi vào Chủ nhật */
export function StateHolidayDialog({ years, existing }: { years: number[]; existing: Holiday[] }) {
  const has = (h: Pick<Holiday, "dateFrom" | "dateTo">) => existing.some((o) => o.dateFrom <= h.dateTo && o.dateTo >= h.dateFrom);
  const [year, setYear] = useState(() => years.find((y) => stateHolidays(y).some((h) => !has(h))) ?? years.at(-1)!);
  const rows = stateHolidays(year), fresh = rows.filter((h) => !has(h)).length;
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline"><CalendarPlus /> Lịch nhà nước</Button>}
      title="Lịch lễ nhà nước" action={(st, form) => addStateHolidays(year, st, form)} submitLabel="Thêm vào lịch" successMessage={`Đã thêm lịch lễ ${year}`}
      description="Tết và Quốc khánh nhà nước chốt từng năm: đối chiếu thông báo của Bộ Nội vụ rồi sửa ngày nếu khác."
    >
      {(err) => (
        <>
          <Field htmlFor="sh-year" label="Năm"><NativeSelect id="sh-year" value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</NativeSelect></Field>
          <ul key={year} className="divide-y rounded-md border text-sm">
            {rows.map((h) => (
              <li key={h.dateFrom}>
                <label className="flex items-center gap-3 px-3 py-1.5">
                  <input type="checkbox" name="pick" value={h.dateFrom} defaultChecked={!has(h)} disabled={has(h)} />
                  <span className="min-w-0 flex-1">{h.name}{!h.paid && <span className="text-muted-foreground"> · chỉ phụ thu xe</span>}</span>
                  <span className="shrink-0 text-right tabular-nums text-muted-foreground">{has(h) ? "đã có" : `${fmtDate(h.dateFrom)}${h.dateTo > h.dateFrom ? ` – ${fmtDate(h.dateTo).slice(0, 5)}` : ""}`}</span>
                </label>
              </li>
            ))}
          </ul>
          {!fresh && <p className="text-sm text-muted-foreground">Năm {year} đã có đủ ngày lễ.</p>}
          {err.pick && <p className="text-xs text-destructive">{err.pick}</p>}
        </>
      )}
    </ActionDialog>
  );
}
