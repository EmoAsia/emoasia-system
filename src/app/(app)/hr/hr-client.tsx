"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { CalendarClock, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  addHoliday, addLeaveAdjustment, cancelLeave, carryOverLeave, decideLeave, deleteHoliday, deleteLeaveAdjustment, deleteSalary, requestLeave, saveEmployee, saveSalary,
} from "@/app/actions/hr";
import { ActionDialog, toastNotice } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRun as useSafeRun } from "@/components/use-run";
import { fmtDate, fmtMonth, vnDay } from "@/lib/domain/dates";
import {
  DEPARTMENT_LABEL, DEPARTMENTS, LEAVE_LIMIT, LEAVE_TYPES, holidaysIn, leaveTypeText, workingDays, type Employee, type LeaveAdjustment, type LeaveType, type SalaryLevel,
} from "@/lib/hr/domain";
import { TAX_METHOD_LABEL, TAX_METHODS } from "@/lib/hr/statutory";

type Res = { ok?: boolean; error?: string; notice?: string; id?: string };
const num = (n: number) => String(n).replace(".", ",");

/** Gọi server action từ nút bấm, báo toast */
export function useRun() {
  const [pending, start] = useSafeRun();
  const router = useRouter();
  const run = (fn: () => Promise<Res>, msg: string, then?: (r: Res) => void) =>
    start(async () => {
      const r = await fn();
      if (r.error) toast.error(r.error);
      else {
        toast.success(msg);
        toastNotice(r);
        then?.(r);
        router.refresh();
      }
    });
  return { pending, run };
}

/* ---------------- Nghỉ phép ---------------- */

/** Phép năm còn xin được tới cuối năm (đã trừ đơn chờ duyệt) */
export interface LeavePerson { id: string; userId?: string; fullName: string; left: number }

export function LeaveRequestDialog({ me, employees, people, holidays, year, defaultOpen }: {
  /** Tự xin nghỉ */
  me?: LeavePerson;
  /** Quản lý tạo hộ: danh sách chọn */
  employees?: LeavePerson[];
  /** Người thay (nhân viên có tài khoản) */
  people: { userId: string; fullName: string }[];
  holidays: string[];
  year: number;
  defaultOpen?: boolean;
}) {
  const [v, setV] = useState({ emp: "", type: "ANNUAL" as LeaveType, s: "", e: "", part: "", sh: false, eh: false });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const who = me ?? employees?.find((x) => x.id === v.emp);
  const oneDay = !!v.s && v.e === v.s;
  // Một ngày: nghỉ chiều = bắt đầu từ buổi chiều, nghỉ sáng = kết thúc buổi sáng (cách lưu của đơn)
  const startHalf = oneDay ? v.part === "PM" : v.sh, endHalf = oneDay ? v.part === "AM" : v.eh;
  const off = new Set(holidays);
  const days = v.s && v.e >= v.s ? workingDays(v.s, v.e, startHalf, endHalf, off) : 0;
  const skipped = v.s && v.e >= v.s ? holidaysIn(v.s, v.e, off) : 0;
  const limit = LEAVE_LIMIT[v.type];
  return (
    <ActionDialog
      trigger={<Button size="sm"><Plus /> {me ? "Xin nghỉ" : "Tạo đơn hộ"}</Button>}
      title={me ? "Đơn xin nghỉ" : "Đơn nghỉ của nhân viên"}
      info={me ? "Người duyệt: Quản lý, Sales Manager (phòng Sales), Ops Manager (phòng Điều hành)" : "Đơn do Quản lý tạo được duyệt luôn"}
      action={requestLeave}
      submitLabel={me ? "Gửi đơn" : "Lưu"}
      successMessage={me ? "Đã gửi đơn" : "Đã lưu đơn nghỉ"}
      formClassName="sm:grid-cols-2"
      defaultOpen={defaultOpen}
      onOpenChange={(o) => o && setV({ emp: "", type: "ANNUAL", s: "", e: "", part: "", sh: false, eh: false })}
    >
      {(err) => (
        <>
          {!me && (
            <Field htmlFor="hr-employeeId" label="Nhân viên" error={err.employeeId} className="col-span-full">
              <NativeSelect id="hr-employeeId" name="employeeId" required value={v.emp} onChange={(e) => set({ emp: e.target.value })}>
                <option value="" disabled>Chọn nhân viên</option>
                {employees?.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
              </NativeSelect>
            </Field>
          )}
          <Field
            htmlFor="hr-type" label="Loại nghỉ" error={err.type} className="col-span-full"
            info="Nghỉ ốm, thai sản: công ty không trả lương ngày nghỉ, BHXH chi trả. Kết hôn 3 ngày, con kết hôn 1 ngày, tang bố mẹ / vợ chồng / con 3 ngày hưởng nguyên lương."
            hint={v.type === "ANNUAL" && who && (!v.s || v.s.startsWith(String(year))) ? `Còn ${num(who.left)} ngày phép năm ${year}` : limit && days > limit ? <span className="text-amber-700">Luật cho {limit} ngày hưởng lương, đơn này {num(days)} ngày</span> : undefined}
          >
            <NativeSelect id="hr-type" name="type" value={v.type} onChange={(e) => set({ type: e.target.value as LeaveType })}>
              {LEAVE_TYPES.map((t) => <option key={t} value={t}>{leaveTypeText(t)}</option>)}
            </NativeSelect>
          </Field>
          <Field htmlFor="hr-startDate" label="Từ ngày" error={err.startDate}>
            <Input id="hr-startDate" type="date" name="startDate" required value={v.s} onChange={(e) => set({ s: e.target.value, e: !v.e || v.e < e.target.value ? e.target.value : v.e })} />
            {!oneDay && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={v.sh} onChange={(e) => set({ sh: e.target.checked })} /> Bắt đầu từ buổi chiều
              </label>
            )}
          </Field>
          <Field htmlFor="hr-endDate" label="Đến ngày" error={err.endDate}>
            <Input id="hr-endDate" type="date" name="endDate" required value={v.e} min={v.s || undefined} onChange={(e) => set({ e: e.target.value })} />
            {!oneDay && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={v.eh} onChange={(e) => set({ eh: e.target.checked })} /> Kết thúc buổi sáng
              </label>
            )}
          </Field>
          {oneDay && (
            <Field htmlFor="hr-part" label="Buổi" className="col-span-full">
              <NativeSelect id="hr-part" value={v.part} onChange={(e) => set({ part: e.target.value })}>
                <option value="">Cả ngày</option>
                <option value="AM">Sáng</option>
                <option value="PM">Chiều</option>
              </NativeSelect>
            </Field>
          )}
          {startHalf && <input type="hidden" name="startHalf" value="on" />}
          {endHalf && <input type="hidden" name="endHalf" value="on" />}
          {v.s && v.e >= v.s && (
            <p className="col-span-full text-sm" aria-live="polite">
              Số ngày nghỉ: <b>{num(days)}</b>
              <span className="text-muted-foreground"> (không tính Chủ nhật{skipped ? `, ${skipped} ngày lễ` : ""})</span>
            </p>
          )}
          <Field htmlFor="hr-reason" label="Lý do" error={err.reason} className="col-span-full">
            <Input id="hr-reason" name="reason" required />
          </Field>
          <Field htmlFor="hr-handoverToId" label="Người thay" error={err.handoverToId} info="Nhận thông báo khi đơn được duyệt" className="col-span-full">
            <NativeSelect id="hr-handoverToId" name="handoverToId" defaultValue="">
              <option value="">— Không —</option>
              {people.filter((p) => p.userId !== who?.userId).map((p) => <option key={p.userId} value={p.userId}>{p.fullName}</option>)}
            </NativeSelect>
          </Field>
          <Field htmlFor="hr-handover" label="Nội dung bàn giao" error={err.handover} className="col-span-full">
            <Textarea id="hr-handover" name="handover" rows={2} />
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

export function LeaveDecisionButtons({ leaveId, className }: { leaveId: string; className?: string }) {
  const { pending, run } = useRun();
  return (
    <div className={className ?? "flex justify-end gap-1"}>
      <Button size="sm" disabled={pending} onClick={() => run(() => decideLeave(leaveId, true), "Đã duyệt")}><Check /> Duyệt</Button>
      <ActionDialog
        trigger={<Button size="sm" variant="outline" disabled={pending}><X /> Từ chối</Button>}
        title="Từ chối đơn nghỉ" submitLabel="Từ chối" successMessage="Đã từ chối"
        action={(_, form) => decideLeave(leaveId, false, String(form.get("note") ?? ""))}
      >
        {(err) => <Field htmlFor="hr-note" label="Lý do" error={err.note}><Input id="hr-note" name="note" required /></Field>}
      </ActionDialog>
    </div>
  );
}

/** `name` = huỷ đơn của người khác: bắt buộc lý do, nhân viên nhận thông báo */
export function CancelLeaveButton({ leaveId, name }: { leaveId: string; name?: string }) {
  const { pending, run } = useRun();
  if (!name) return <Button size="sm" variant="ghost" disabled={pending} onClick={() => confirmDialog("Huỷ đơn nghỉ này?", "Huỷ đơn").then((ok) => { if (ok) run(() => cancelLeave(leaveId), "Đã huỷ đơn"); })}>Huỷ</Button>;
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="ghost">Huỷ</Button>}
      title={`Huỷ đơn nghỉ · ${name}`} submitLabel="Huỷ đơn" successMessage="Đã huỷ đơn"
      action={(_, form) => cancelLeave(leaveId, String(form.get("note") ?? ""))}
    >
      {(err) => <Field htmlFor="hr-note" label="Lý do" error={err.note}><Input id="hr-note" name="note" required /></Field>}
    </ActionDialog>
  );
}

export function AdjustmentDialog({ employee, year, rows }: { employee: { id: string; fullName: string }; year: number; rows: (LeaveAdjustment & { by?: string })[] }) {
  const { pending, run } = useRun();
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="ghost">± Phép</Button>}
      title={`Điều chỉnh phép năm · ${employee.fullName}`}
      info="Phép tồn năm trước, phép thưởng… Số âm để trừ."
      action={addLeaveAdjustment}
      submitLabel="Thêm"
      formClassName="grid-cols-2"
    >
      {(err) => (
        <>
          {rows.length > 0 && (
            <ul className="col-span-full divide-y rounded-md border text-sm">
              {rows.map((a) => (
                <li key={a.id} className="flex items-center gap-2 px-3 py-1.5">
                  <b className="w-12 shrink-0 tabular-nums">{a.days > 0 ? "+" : ""}{num(a.days)}</b>
                  <span className="min-w-0 flex-1">{a.note}<span className="block text-xs text-muted-foreground">{a.year}{a.createdAt ? ` · ${fmtDate(vnDay(a.createdAt))}` : ""}{a.by ? ` · ${a.by}` : ""}</span></span>
                  <Button type="button" size="icon" variant="ghost" className="size-7" disabled={pending} aria-label={`Xoá ${a.note ?? "điều chỉnh"}`} onClick={() => confirmDialog("Xoá điều chỉnh này?", "Xoá").then((ok) => { if (ok) run(() => deleteLeaveAdjustment(a.id), "Đã xoá"); })}><Trash2 /></Button>
                </li>
              ))}
            </ul>
          )}
          <input type="hidden" name="employeeId" value={employee.id} />
          <Field htmlFor="hr-year" label="Năm" error={err.year}><Input id="hr-year" name="year" type="number" defaultValue={year} /></Field>
          <Field htmlFor="hr-days" label="Số ngày" error={err.days}><Input id="hr-days" name="days" type="number" step="0.5" required /></Field>
          <Field htmlFor="hr-note" label="Lý do" error={err.note} className="col-span-full"><Input id="hr-note" name="note" required /></Field>
        </>
      )}
    </ActionDialog>
  );
}

/** Chuyển phép chưa nghỉ sang năm sau cho mọi người một lượt */
export function CarryOverDialog({ year, rows }: { year: number; rows: { id: string; fullName: string; left: number; carried?: number }[] }) {
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline"><CalendarClock /> Chuyển phép {year}</Button>}
      title={`Chuyển phép ${year} sang ${year + 1}`}
      info="Điền sẵn số phép còn lại cuối năm, sửa theo quy định công ty (0 = không chuyển). Lưu lại lần nữa thì ghi đè, không cộng thêm."
      action={carryOverLeave.bind(null, year)}
      successMessage={`Đã chuyển phép sang ${year + 1}`}
    >
      {(err) => (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 font-medium">Nhân viên</th><th className="py-1 text-right font-medium">Còn lại</th><th className="w-28 py-1 pl-3 font-medium">Số ngày chuyển</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t">
                <td className="py-1.5">{r.fullName}</td>
                <td className="py-1.5 text-right tabular-nums">{num(r.left)}</td>
                <td className="py-1.5 pl-3">
                  <Input name={`days-${r.id}`} aria-label={`Số ngày chuyển của ${r.fullName}`} type="number" min="0" step="0.5" className="h-8" defaultValue={r.carried ?? Math.max(0, r.left)} />
                  {err[`days-${r.id}`] && <p className="text-xs text-destructive">{err[`days-${r.id}`]}</p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </ActionDialog>
  );
}

/* ---------------- Ngày lễ (Thông số kinh doanh › Danh mục chọn) ---------------- */

export function HolidayDialog() {
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline"><Plus /> Thêm</Button>}
      title="Ngày lễ" action={addHoliday} formClassName="sm:grid-cols-2"
      info="Ngày nghỉ bù cũng thêm ở đây. Đơn nghỉ đã gửi được tính lại số ngày."
    >
      {(err) => (
        <>
          <Field htmlFor="hr-name" label="Tên" error={err.name} className="col-span-full"><Input id="hr-name" name="name" required /></Field>
          <Field htmlFor="hr-start" label="Từ ngày" error={err.start}><Input id="hr-start" name="start" type="date" required /></Field>
          <Field htmlFor="hr-end" label="Đến ngày" error={err.end}><Input id="hr-end" name="end" type="date" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteHolidayButton({ date, name }: { date: string; name: string }) {
  const { pending, run } = useRun();
  return <Button size="icon" variant="ghost" className="size-7" disabled={pending} aria-label={`Xoá ${name} ${fmtDate(date)}`} onClick={() => confirmDialog(`Xoá ${name} ${fmtDate(date)}? Đơn nghỉ trùng ngày này bị tính thêm ngày.`, "Xoá").then((ok) => { if (ok) run(() => deleteHoliday(date), "Đã xoá"); })}><Trash2 /></Button>;
}

/* ---------------- Hồ sơ nhân viên ---------------- */

function SalaryFields({ level, err }: { level?: SalaryLevel; err: Record<string, string> }) {
  return (
    <>
      <Field htmlFor="hr-baseSalary" label="Lương cơ bản" error={err.baseSalary}><MoneyInput id="hr-baseSalary" name="baseSalary" required defaultValue={level?.baseSalary} /></Field>
      <Field htmlFor="hr-insuranceBase" label="Lương đóng bảo hiểm" error={err.insuranceBase} info="Trống = chưa đóng bảo hiểm"><MoneyInput id="hr-insuranceBase" name="insuranceBase" defaultValue={level?.insuranceBase} /></Field>
      <Field htmlFor="hr-allowance" label="Phụ cấp cố định" error={err.allowance} info="Đủ công nhận đủ; nghỉ không lương hoặc làm chưa đủ tháng thì tính theo công thực tế"><MoneyInput id="hr-allowance" name="allowance" defaultValue={level?.allowance || undefined} /></Field>
      <Field htmlFor="hr-allowanceNontax" label="Phụ cấp miễn thuế" error={err.allowanceNontax} info="Phần nằm trong phụ cấp cố định không tính thuế TNCN, vd. tiền ăn giữa ca tới 1.200.000 / tháng"><MoneyInput id="hr-allowanceNontax" name="allowanceNontax" defaultValue={level?.allowanceNontax || undefined} /></Field>
    </>
  );
}

export function EmployeeDialog({ employee: e, users }: { employee?: Employee; users: { id: string; name: string; email: string }[] }) {
  return (
    <ActionDialog
      trigger={
        e ? <Button size="icon" variant="ghost" aria-label={`Sửa ${e.fullName}`}><Pencil /></Button> : <Button size="sm"><Plus /> Thêm nhân viên</Button>
      }
      title={e ? `Hồ sơ · ${e.fullName}` : "Nhân viên mới"}
      action={saveEmployee.bind(null, e?.id ?? null)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(err) => (
        <>
          <Field htmlFor="hr-fullName" label="Họ tên" error={err.fullName}><Input id="hr-fullName" name="fullName" defaultValue={e?.fullName} required /></Field>
          <Field htmlFor="hr-userId" label="Tài khoản đăng nhập" error={err.userId} info="Để tự xin nghỉ, xem phiếu lương và tính hoa hồng, KPI vào lương">
            <NativeSelect id="hr-userId" name="userId" defaultValue={e?.userId ?? ""}>
              <option value="">— Không gắn —</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name} · {u.email}</option>)}
            </NativeSelect>
          </Field>
          <Field htmlFor="hr-email" label="Email" error={err.email}><Input id="hr-email" name="email" type="email" defaultValue={e?.email} /></Field>
          <Field htmlFor="hr-department" label="Phòng ban" error={err.department}>
            <NativeSelect id="hr-department" name="department" defaultValue={e?.department ?? "SALES"}>
              {DEPARTMENTS.map((d) => <option key={d} value={d}>{DEPARTMENT_LABEL[d]}</option>)}
            </NativeSelect>
          </Field>
          <Field htmlFor="hr-title" label="Chức danh" error={err.title}><Input id="hr-title" name="title" defaultValue={e?.title} /></Field>
          <Field htmlFor="hr-grade" label="Bậc" error={err.grade}><Input id="hr-grade" name="grade" defaultValue={e?.grade} /></Field>
          <Field htmlFor="hr-startDate" label="Ngày vào làm" error={err.startDate} info="Tháng đầu trả lương từ ngày này"><Input id="hr-startDate" name="startDate" type="date" defaultValue={e?.startDate} /></Field>
          <Field htmlFor="hr-endDate" label="Ngày làm cuối" error={err.endDate} info="Điền khi nghỉ việc: lương tính tới ngày này, thêm tiền phép chưa nghỉ; hoa hồng tour về sau vẫn trả ở các kỳ lương tiếp theo"><Input id="hr-endDate" name="endDate" type="date" defaultValue={e?.endDate} /></Field>
          <Field htmlFor="hr-probationEnd" label="Hết thử việc" error={err.probationEnd} info="Hưởng mức thử việc tới hết ngày này, sau đó đủ lương. Trống = không thử việc"><Input id="hr-probationEnd" name="probationEnd" type="date" defaultValue={e?.probationEnd} /></Field>
          <Field htmlFor="hr-probationRate" label="Mức thử việc (%)" error={err.probationRate}><Input id="hr-probationRate" name="probationRate" type="number" min="0" max="100" defaultValue={e?.probationRate ?? 85} /></Field>
          {!e && <SalaryFields err={err} />}
          <Field htmlFor="hr-taxMethod" label="Thuế TNCN" error={err.taxMethod} info="Luỹ tiến: hợp đồng từ 3 tháng. Khấu trừ 10%: thử việc ký riêng hoặc hợp đồng dưới 3 tháng, từ 5.000.000 mỗi lần trả. Không khấu trừ: có cam kết thu nhập">
            <NativeSelect id="hr-taxMethod" name="taxMethod" defaultValue={e?.taxMethod ?? "PROGRESSIVE"}>
              {TAX_METHODS.map((t) => <option key={t} value={t}>{TAX_METHOD_LABEL[t]}</option>)}
            </NativeSelect>
          </Field>
          <Field htmlFor="hr-dependents" label="Người phụ thuộc" error={err.dependents}><Input id="hr-dependents" name="dependents" type="number" min="0" defaultValue={e?.dependents ?? 0} /></Field>
          <Field htmlFor="hr-annualLeaveDays" label="Phép năm (ngày / năm)" error={err.annualLeaveDays} info="Chưa gồm phép thâm niên: cứ đủ 5 năm app tự cộng 1 ngày"><Input id="hr-annualLeaveDays" name="annualLeaveDays" type="number" min="0" step="0.5" defaultValue={e?.annualLeaveDays ?? 12} /></Field>
          <Field htmlFor="hr-bankName" label="Ngân hàng" error={err.bankName}><Input id="hr-bankName" name="bankName" defaultValue={e?.bankName} /></Field>
          <Field htmlFor="hr-bankAccount" label="Số tài khoản" error={err.bankAccount}><Input id="hr-bankAccount" name="bankAccount" inputMode="numeric" defaultValue={e?.bankAccount} /></Field>
          <Field htmlFor="hr-bankHolder" label="Chủ tài khoản" error={err.bankHolder} info="Trống = họ tên nhân viên"><Input id="hr-bankHolder" name="bankHolder" defaultValue={e?.bankHolder} /></Field>
          <Field htmlFor="hr-note" label="Ghi chú" error={err.note} className="col-span-full"><Textarea id="hr-note" name="note" rows={2} defaultValue={e?.note} /></Field>
          <label className="col-span-full flex items-center gap-2 text-sm">
            <input type="checkbox" name="kpiEligible" defaultChecked={e?.kpiEligible ?? false} /> Được thưởng KPI doanh thu
          </label>
        </>
      )}
    </ActionDialog>
  );
}

/** Lương theo tháng áp dụng: mức cũ giữ lại làm lịch sử, bảng lương mỗi tháng lấy đúng mức của tháng đó */
export function SalaryDialog({ employee, levels, months }: { employee: { id: string; fullName: string }; levels: SalaryLevel[]; months: string[] }) {
  const { pending, run } = useRun();
  const latest = levels[0];
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="ghost">Lương</Button>}
      title={`Lương · ${employee.fullName}`}
      info="Đổi lương: chọn tháng áp dụng rồi lưu mức mới. Cùng tháng áp dụng thì ghi đè mức đang có. Bảng lương nháp cần bấm Tính lại."
      action={saveSalary.bind(null, employee.id)}
      submitLabel="Lưu mức lương"
      className="sm:max-w-xl"
      formClassName="sm:grid-cols-2"
    >
      {(err) => (
        <>
          <ul className="col-span-full divide-y rounded-md border text-sm">
            {levels.map((l) => (
              <li key={l.id} className="flex items-center gap-2 px-3 py-1.5">
                <span className="w-20 shrink-0">Từ {fmtMonth(l.fromMonth)}</span>
                <span className="min-w-0 flex-1">
                  <b className="tabular-nums">{l.baseSalary.toLocaleString("vi-VN")}</b>
                  <span className="block text-xs text-muted-foreground">
                    {[l.insuranceBase ? `BH ${l.insuranceBase.toLocaleString("vi-VN")}` : "Chưa đóng BH", l.allowance ? `Phụ cấp ${l.allowance.toLocaleString("vi-VN")}` : "", l.note].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {levels.length > 1 && <Button type="button" size="icon" variant="ghost" className="size-7" disabled={pending} aria-label={`Xoá mức từ ${fmtMonth(l.fromMonth)}`} onClick={() => confirmDialog(`Xoá mức lương từ ${fmtMonth(l.fromMonth)}?`, "Xoá").then((ok) => { if (ok) run(() => deleteSalary(l.id), "Đã xoá"); })}><Trash2 /></Button>}
              </li>
            ))}
          </ul>
          <Field htmlFor="hr-fromMonth" label="Áp dụng từ tháng" error={err.fromMonth} className="col-span-full">
            <NativeSelect id="hr-fromMonth" name="fromMonth" defaultValue="" required>
              <option value="" disabled>Chọn tháng</option>
              {months.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}
            </NativeSelect>
          </Field>
          <SalaryFields level={latest} err={err} />
          <Field htmlFor="hr-salaryNote" label="Ghi chú" error={err.note} className="col-span-full"><Input id="hr-salaryNote" name="note" /></Field>
        </>
      )}
    </ActionDialog>
  );
}
