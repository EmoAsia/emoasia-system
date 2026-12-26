"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { Pencil, Plus, Printer, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { adjustCommissions, createPayroll, deletePayroll, payPayroll, recalcPayroll, savePayslip, setPayrollStatus, unpayPayroll } from "@/app/actions/hr-payroll";
import { ActionDialog } from "@/components/action-dialog";
import { Field } from "@/components/form-field";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { bookingUrl } from "@/lib/trip-nav";
import { isEdited, type AutoKey, type ManualKey, type Payroll, type Payslip } from "@/lib/hr/payroll";
import type { PayslipLineView } from "@/lib/hr/repo";
import { useRun } from "../hr-client";

const vnd = (n: number) => Math.round(n).toLocaleString("vi-VN");

export function CreatePayrollButton({ month, label }: { month: string; label: string }) {
  const { pending, run } = useRun();
  const router = useRouter();
  return (
    <Button size="sm" disabled={pending} onClick={() => run(() => createPayroll(month), "Đã tạo bảng lương nháp", (r) => r.id && router.push(`/hr/payroll/${r.id}`))}>
      <Plus /> {pending ? "Đang tạo…" : label}
    </Button>
  );
}

export function RecalcButton({ id }: { id: string }) {
  const { pending, run } = useRun();
  return <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => recalcPayroll(id), "Đã tính lại")}><RefreshCw /> {pending ? "Đang tính…" : "Tính lại"}</Button>;
}

export function PayrollStatusButtons({ id, status, manage, title, people, net, warnings, funds, book, today }: {
  id: string; status: Payroll["status"]; title: string;
  /** Quản lý: chốt, mở lại, xoá. Kế toán chỉ đánh dấu đã trả */
  manage: boolean; people: number; net: number; warnings: string[]; funds?: FundOption[];
  /** Module Tài chính bật → trả lương ghi 1 khoản chi vào quỹ */
  book: boolean; today: string;
}) {
  const { pending, run } = useRun();
  const router = useRouter();
  if (status === "DRAFT")
    return manage && (
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => confirmDialog("Xoá bảng lương nháp này? Khoản nhập tay và ô đã sửa mất theo.", "Xoá nháp").then((ok) => { if (ok) run(() => deletePayroll(id), "Đã xoá", () => router.push("/hr/payroll")); })}>Xoá nháp</Button>
        <ActionDialog
          trigger={<Button size="sm" disabled={pending}>Chốt bảng lương</Button>}
          title={`Chốt ${title}`}
          description={`${people} nhân viên, tổng thực lĩnh ${vnd(net)}đ. Sau khi chốt, từng người xem được phiếu lương của mình và nhận thông báo.`}
          action={() => setPayrollStatus(id, "FINAL")}
          submitLabel="Chốt" successMessage="Đã chốt bảng lương"
        >
          {() => warnings.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <b className="font-medium">Cần xem ({warnings.length})</b>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            </div>
          )}
        </ActionDialog>
      </div>
    );
  if (status === "PAID")
    return <Button size="sm" variant="outline" disabled={pending} onClick={() => confirmDialog(book ? "Bỏ đã trả? Khoản chi lương đã ghi ở Thu chi bị huỷ." : "Bỏ đã trả?", "Bỏ đã trả").then((ok) => { if (ok) run(() => unpayPayroll(id), "Đã bỏ đã trả"); })}>Bỏ đã trả</Button>;
  return (
    <div className="flex gap-2">
      {manage && <Button size="sm" variant="outline" disabled={pending} onClick={() => confirmDialog("Mở lại bảng lương? Nhân viên không xem được phiếu cho tới khi chốt lại.", "Mở lại").then((ok) => { if (ok) run(() => setPayrollStatus(id, "DRAFT"), "Đã mở lại"); })}>Mở lại</Button>}
      <ActionDialog
        trigger={<Button size="sm" disabled={pending}>Đã trả lương</Button>}
        title={`Trả ${title}`}
        description={book ? `Ghi 1 khoản chi ${vnd(net)}đ vào Thu chi, không vào lãi lỗ (chi phí lương lấy từ bảng lương).` : `Tổng thực lĩnh ${vnd(net)}đ.`}
        action={payPayroll.bind(null, id)}
        submitLabel="Đã trả" successMessage="Đã ghi trả lương"
        formClassName="sm:grid-cols-2"
      >
        {(err) => (
          <>
            <Field htmlFor="hr-date" label="Ngày trả" error={err.date}><Input id="hr-date" name="date" type="date" defaultValue={today} max={today} required /></Field>
            {book && <FundSelect funds={funds} id="hr-accountId" label="Quỹ chi" required error={err.accountId} currency="VND" />}
          </>
        )}
      </ActionDialog>
    </div>
  );
}

const FIELDS: { k: AutoKey | ManualKey; label: string; auto?: boolean; signed?: boolean; info?: string }[] = [
  { k: "unpaidDays", label: "Ngày nghỉ trừ lương", auto: true },
  { k: "allowance", label: "Phụ cấp", auto: true },
  { k: "kpiBonus", label: "Thưởng KPI", auto: true },
  { k: "holidayPay", label: "Làm ngày lễ", auto: true, info: "Trả thêm % lương ngày cho ngày lễ đã ghi đi làm ở Nghỉ phép & lịch làm việc" },
  { k: "leaveAdjust", label: "Bù trừ công tháng trước", auto: true, signed: true, info: "Nghỉ không lương ghi hoặc huỷ sau khi tháng đó đã lập lương" },
  { k: "leavePayout", label: "Phép chưa nghỉ", auto: true, info: "Trả khi nghỉ việc: số phép còn lại × lương cơ bản / công định mức" },
  { k: "socialReview", label: "Thưởng review MXH" },
  { k: "yearEndBonus", label: "Thưởng cuối năm" },
  { k: "otherTaxable", label: "Điều chỉnh khác (chịu thuế)", signed: true },
  { k: "otherNontaxable", label: "Điều chỉnh khác (không chịu thuế)", signed: true },
  { k: "insurance", label: "Bảo hiểm", auto: true },
  { k: "pit", label: "Thuế TNCN", auto: true },
];

export function PayslipEditDialog({ p }: { p: Payslip }) {
  return (
    <ActionDialog
      trigger={<Button size="icon" variant="ghost" aria-label={`Sửa phiếu ${p.fullName}`}><Pencil /></Button>}
      title={`Phiếu lương · ${p.fullName}`}
      info="Hoa hồng sửa theo từng tour: bấm vào số ở cột Hoa hồng. Bảo hiểm và thuế tự tính lại theo số vừa sửa. Ô có số tự tính: sửa tay thì giữ số đã sửa khi bấm Tính lại, xoá trống thì về số tự tính."
      action={savePayslip.bind(null, p.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(err) => (
        <>
          {FIELDS.map(({ k, label, auto, signed, info }) => {
            const own = auto ? p.auto[k as AutoKey] : undefined, edited = auto && isEdited(p, k as AutoKey);
            const common = { id: `hr-${k}`, name: k, placeholder: own === undefined ? "0" : vnd(own) };
            return (
              <Field key={k} htmlFor={`hr-${k}`} label={label} error={err[k]} info={info} hint={edited ? `Tự tính: ${k === "unpaidDays" ? own : vnd(own!)}` : undefined}>
                {k === "unpaidDays" ? <Input {...common} type="number" step="0.5" min="0" defaultValue={p[k]} />
                  : signed ? <Input {...common} inputMode="text" className="tabular-nums" defaultValue={p[k] || edited ? vnd(p[k]) : ""} />
                  : <MoneyInput {...common} defaultValue={p[k] || (edited ? 0 : "")} />}
              </Field>
            );
          })}
          <Field htmlFor="hr-note" label="Ghi chú" error={err.note} info="Nhân viên thấy trên phiếu" className="col-span-full"><Input id="hr-note" name="note" defaultValue={p.note} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

/** Hoa hồng của một phiếu nháp theo từng tour: số app tính, số trả, lý do khi khác nhau */
export function CommissionDialog({ p, lines, label }: { p: Pick<Payslip, "id" | "fullName">; lines: PayslipLineView[]; label?: string }) {
  return (
    <ActionDialog
      trigger={label ? <Button size="sm" variant="outline"><Pencil /> {label}</Button>
        : <button type="button" className="tabular-nums underline decoration-dotted underline-offset-4 hover:decoration-solid" aria-label={`Hoa hồng theo tour ${p.fullName}`}>{vnd(lines.reduce((t, l) => t + l.amount, 0))}</button>}
      title={`Hoa hồng · ${p.fullName}`}
      info="Sửa số của tour nào thì ghi lý do cho tour đó, nhân viên thấy lý do trên phiếu. Tính lại giữ số đã sửa; kỳ sau app chỉ bù trừ phần tour đổi thêm. Xoá trống = số app tính."
      action={adjustCommissions.bind(null, p.id)}
      className="sm:max-w-2xl"
    >
      {(err) => (
        <ul className="divide-y rounded-md border">
          {lines.map((l) => {
            const key = `${l.kind}|${l.bookingId}`, auto = l.autoAmount ?? l.amount;
            return (
              <li key={key} className="grid gap-x-3 gap-y-2 px-3 py-2.5 sm:grid-cols-[1fr_9rem_1fr]">
                <div className="min-w-0 self-center text-sm">
                  <a href={bookingUrl({ id: l.bookingId! })} target="_blank" className="font-medium underline-offset-4 hover:underline">{l.bookingNo}</a> {l.customerName}
                  <div className="text-xs text-muted-foreground">{l.kind === "COMMISSION_SUPPORT" ? "Hỗ trợ · " : ""}App tính {vnd(auto)}</div>
                </div>
                <Field htmlFor={`amount-${key}`} label="Số trả" error={err[`amount:${key}`]}><Input id={`amount-${key}`} name={`amount:${key}`} className="tabular-nums" placeholder={vnd(auto)} defaultValue={vnd(l.amount)} /></Field>
                <Field htmlFor={`reason-${key}`} label="Lý do" error={err[`reason:${key}`]}><Input id={`reason-${key}`} name={`reason:${key}`} maxLength={300} defaultValue={l.reason} placeholder="Khi số trả khác số app tính" /></Field>
              </li>
            );
          })}
        </ul>
      )}
    </ActionDialog>
  );
}

export function PrintButton() {
  return <Button size="sm" variant="outline" onClick={() => window.print()} className="print:hidden"><Printer /> In / PDF</Button>;
}
