"use client";

import { Check, Pencil, Plus, Printer, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  addLeaveAdjustment, cancelLeave, createPayroll, decideLeave, deletePayroll, payPayroll, requestLeave, saveEmployee, savePayslip, setPayrollStatus,
} from "@/app/actions/hr";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DEPARTMENT_LABEL, DEPARTMENTS, LEAVE_TYPE_LABEL, LEAVE_TYPES, workingDays, type Employee,
} from "@/lib/hr/domain";
import type { Payslip } from "@/lib/hr/repo";

type Res = { ok?: boolean; error?: string; id?: string };

/** Gọi server action từ nút bấm, báo toast */
function useRun() {
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (fn: () => Promise<Res>, msg: string, then?: (r: Res) => void) =>
    start(async () => {
      const r = await fn();
      if (r.error) toast.error(r.error);
      else {
        toast.success(msg);
        then?.(r);
        router.refresh();
      }
    });
  return { pending, run };
}

/* ---------------- Nghỉ phép ---------------- */

export function LeaveRequestDialog({ employees, label = "Xin nghỉ" }: { employees?: { id: string; fullName: string }[]; label?: string }) {
  const [range, setRange] = useState({ s: "", e: "", sh: false, eh: false });
  const est = range.s && range.e ? workingDays(range.s, range.e, range.sh, range.eh) : 0;
  return (
    <ActionDialog
      trigger={
        <Button size="sm">
          <Plus /> {label}
        </Button>
      }
      title={employees ? "Tạo đơn nghỉ cho nhân viên" : "Đơn xin nghỉ"}
      info={employees ? "Đơn do Quản lý tạo được duyệt luôn" : "Gửi tới người duyệt (Quản lý / Sales Manager)"}
      action={requestLeave}
      submitLabel={employees ? "Lưu" : "Gửi đơn"}
      successMessage={employees ? "Đã lưu đơn nghỉ" : "Đã gửi đơn — chờ duyệt"}
      formClassName="sm:grid-cols-2"
    >
      {(err) => (
        <>
          {employees && (
            <Field htmlFor="hr-employeeId" label="Nhân viên" error={err.employeeId} className="col-span-full">
              <NativeSelect id="hr-employeeId" name="employeeId" required defaultValue="">
                <option value="" disabled>
                  Chọn nhân viên
                </option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field htmlFor="hr-type" label="Loại nghỉ" error={err.type} className="col-span-full">
            <NativeSelect id="hr-type" name="type" defaultValue="ANNUAL">
              {LEAVE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {LEAVE_TYPE_LABEL[t]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field htmlFor="hr-startDate" label="Từ ngày" error={err.startDate}>
            <Input id="hr-startDate" type="date" name="startDate" required onChange={(e) => setRange((r) => ({ ...r, s: e.target.value, e: r.e || e.target.value }))} />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" name="startHalf" onChange={(e) => setRange((r) => ({ ...r, sh: e.target.checked }))} /> Nghỉ nửa ngày (buổi chiều)
            </label>
          </Field>
          <Field htmlFor="hr-endDate" label="Đến ngày" error={err.endDate}>
            <Input id="hr-endDate" type="date" name="endDate" required value={range.e} onChange={(e) => setRange((r) => ({ ...r, e: e.target.value }))} />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" name="endHalf" onChange={(e) => setRange((r) => ({ ...r, eh: e.target.checked }))} /> Nghỉ nửa ngày (buổi sáng)
            </label>
          </Field>
          <Field htmlFor="hr-days" label="Số ngày nghỉ" error={err.days} hint={est ? `Tự tính: ${est} ngày (bỏ Chủ nhật) — sửa nếu có ngày lễ` : "Tự tính theo ngày làm việc"} className="col-span-full">
            <Input id="hr-days" name="days" type="number" step="0.5" min="0.5" placeholder={est ? String(est) : ""} />
          </Field>
          <Field htmlFor="hr-reason" label="Lý do" error={err.reason} className="col-span-full">
            <Input id="hr-reason" name="reason" required />
          </Field>
          <Field htmlFor="hr-handover" label="Bàn giao công việc" error={err.handover} info="Ai xử lý khách / việc của bạn trong thời gian nghỉ" className="col-span-full">
            <Textarea id="hr-handover" name="handover" rows={2} />
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

export function LeaveDecisionButtons({ leaveId }: { leaveId: string }) {
  const { pending, run } = useRun();
  return (
    <div className="flex justify-end gap-1">
      <Button size="sm" disabled={pending} onClick={() => run(() => decideLeave(leaveId, true), "Đã duyệt")}>
        <Check /> Duyệt
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() => {
          const note = window.prompt("Lý do từ chối (tuỳ chọn)") ?? undefined;
          run(() => decideLeave(leaveId, false, note), "Đã từ chối");
        }}
      >
        <X /> Từ chối
      </Button>
    </div>
  );
}

export function CancelLeaveButton({ leaveId }: { leaveId: string }) {
  const { pending, run } = useRun();
  return (
    <Button size="sm" variant="ghost" disabled={pending} onClick={() => confirm("Huỷ đơn nghỉ này?") && run(() => cancelLeave(leaveId), "Đã huỷ đơn")}>
      Huỷ
    </Button>
  );
}

export function AdjustmentDialog({ employee, year }: { employee: { id: string; fullName: string }; year: number }) {
  return (
    <ActionDialog
      trigger={
        <Button size="sm" variant="ghost">
          ± Phép
        </Button>
      }
      title={`Điều chỉnh phép năm · ${employee.fullName}`}
      info="Cộng phép tồn năm trước, phép thưởng… hoặc trừ (số âm)"
      action={addLeaveAdjustment}
      formClassName="sm:grid-cols-2"
    >
      {(err) => (
        <>
          <input type="hidden" name="employeeId" value={employee.id} />
          <Field htmlFor="hr-year" label="Năm" error={err.year}>
            <Input id="hr-year" name="year" type="number" defaultValue={year} />
          </Field>
          <Field htmlFor="hr-days" label="Số ngày" error={err.days}>
            <Input id="hr-days" name="days" type="number" step="0.5" required />
          </Field>
          <Field htmlFor="hr-note" label="Ghi chú" error={err.note} className="col-span-full">
            <Input id="hr-note" name="note" required placeholder="Phép tồn năm trước" />
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

/* ---------------- Hồ sơ nhân viên ---------------- */

export function EmployeeDialog({ employee, users }: { employee?: Employee; users: { id: string; name: string; email: string }[] }) {
  const e = employee;
  return (
    <ActionDialog
      trigger={
        e ? (
          <Button size="icon" variant="ghost" aria-label={`Sửa ${e.fullName}`}>
            <Pencil />
          </Button>
        ) : (
          <Button size="sm">
            <Plus /> Thêm nhân viên
          </Button>
        )
      }
      title={e ? `Hồ sơ · ${e.fullName}` : "Thêm nhân viên"}
      action={saveEmployee.bind(null, e?.id ?? null)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(err) => (
        <>
          <Field htmlFor="hr-fullName" label="Họ tên" error={err.fullName}>
            <Input id="hr-fullName" name="fullName" defaultValue={e?.fullName} required />
          </Field>
          <Field htmlFor="hr-userId" label="Tài khoản đăng nhập" error={err.userId} info="Để nhân viên tự xin nghỉ, xem phiếu lương">
            <NativeSelect id="hr-userId" name="userId" defaultValue={e?.userId ?? ""}>
              <option value="">— Không gắn —</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {u.email}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field htmlFor="hr-email" label="Email" error={err.email}>
            <Input id="hr-email" name="email" type="email" defaultValue={e?.email} />
          </Field>
          <Field htmlFor="hr-department" label="Phòng ban" error={err.department}>
            <NativeSelect id="hr-department" name="department" defaultValue={e?.department ?? "SALES"}>
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {DEPARTMENT_LABEL[d]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field htmlFor="hr-title" label="Chức danh" error={err.title}>
            <Input id="hr-title" name="title" defaultValue={e?.title} />
          </Field>
          <Field htmlFor="hr-grade" label="Bậc (grade)" error={err.grade}>
            <Input id="hr-grade" name="grade" defaultValue={e?.grade} />
          </Field>
          <Field htmlFor="hr-startDate" label="Ngày vào làm" error={err.startDate}>
            <Input id="hr-startDate" name="startDate" type="date" defaultValue={e?.startDate} />
          </Field>
          <Field htmlFor="hr-probationEnd" label="Hết thử việc" error={err.probationEnd}>
            <Input id="hr-probationEnd" name="probationEnd" type="date" defaultValue={e?.probationEnd} />
          </Field>
          <Field htmlFor="hr-baseSalary" label="Lương cơ bản (VND)" error={err.baseSalary}>
            <Input id="hr-baseSalary" name="baseSalary" type="number" min="0" step="1000" defaultValue={e?.baseSalary ?? 0} />
          </Field>
          <Field htmlFor="hr-salaryRate" label="Mức hưởng (%)" error={err.salaryRate} info="Thử việc thường 85%">
            <Input id="hr-salaryRate" name="salaryRate" type="number" min="0" max="100" defaultValue={e?.salaryRate ?? 100} />
          </Field>
          <Field htmlFor="hr-insuranceBase" label="Lương đóng bảo hiểm" error={err.insuranceBase} info="Bỏ trống nếu chưa đóng BH (10,5% người lao động)">
            <Input id="hr-insuranceBase" name="insuranceBase" type="number" min="0" step="1000" defaultValue={e?.insuranceBase ?? ""} />
          </Field>
          <Field htmlFor="hr-dependents" label="Người phụ thuộc" error={err.dependents}>
            <Input id="hr-dependents" name="dependents" type="number" min="0" defaultValue={e?.dependents ?? 0} />
          </Field>
          <Field htmlFor="hr-annualLeaveDays" label="Phép năm (ngày/năm)" error={err.annualLeaveDays}>
            <Input id="hr-annualLeaveDays" name="annualLeaveDays" type="number" min="0" step="0.5" defaultValue={e?.annualLeaveDays ?? 12} />
          </Field>
          <Field htmlFor="hr-bankAccount" label="Tài khoản ngân hàng" error={err.bankAccount}>
            <Input id="hr-bankAccount" name="bankAccount" defaultValue={e?.bankAccount} />
          </Field>
          <Field htmlFor="hr-note" label="Ghi chú" error={err.note} className="col-span-full">
            <Textarea id="hr-note" name="note" rows={2} defaultValue={e?.note} />
          </Field>
          <label className="col-span-full flex items-center gap-2 text-sm">
            <input type="checkbox" name="kpiEligible" defaultChecked={e?.kpiEligible ?? false} /> Được thưởng KPI doanh thu
            <span className="text-xs text-muted-foreground">(theo booking chốt trong tháng mà nhân viên là sales chính, cần gắn tài khoản)</span>
          </label>
          <label className="col-span-full flex items-center gap-2 text-sm">
            <input type="checkbox" name="active" defaultChecked={e?.active ?? true} /> Đang làm việc
          </label>
        </>
      )}
    </ActionDialog>
  );
}

/* ---------------- Bảng lương ---------------- */

export function CreatePayrollButton({ month, label }: { month: string; label: string }) {
  const { pending, run } = useRun();
  const router = useRouter();
  return (
    <Button size="sm" disabled={pending} onClick={() => run(() => createPayroll(month), "Đã tạo bảng lương", (r) => r.id && router.push(`/hr/payroll/${r.id}`))}>
      <Plus /> {pending ? "Đang tạo…" : label}
    </Button>
  );
}

type PayInfo = { accounts: { id: string; name: string }[]; today: string; net: number; hasEntry: boolean };

/** "Đã trả lương" khi bật Kế toán: chọn ngày + quỹ chi → sinh phiếu chi trong Sổ quỹ */
function PayPayrollDialog({ id, pay }: { id: string; pay: PayInfo }) {
  return (
    <ActionDialog
      trigger={<Button size="sm">Đã trả lương</Button>}
      title="Đánh dấu đã trả lương"
      description={`Ghi 1 phiếu chi ${pay.net.toLocaleString("vi-VN")}đ (tổng thực lĩnh) vào Sổ quỹ.`}
      info="Phiếu chi thuộc danh mục Trả lương nhân viên — không vào lãi lỗ (chi phí lương đã tính từ bảng lương). Bảo hiểm phần trừ lương và thuế TNCN nộp sau, ghi ở Sổ quỹ theo danh mục riêng."
      action={payPayroll.bind(null, id)}
      submitLabel="Đã trả"
      successMessage="Đã trả lương — đã ghi phiếu chi"
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Ngày trả" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={pay.today} /></Field>
          <Field label="Chi từ quỹ" htmlFor="accountId" error={e.accountId}>
            <NativeSelect id="accountId" name="accountId" defaultValue={pay.accounts[0]?.id}>
              {pay.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </NativeSelect>
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

export function PayrollStatusButtons({ id, status, pay }: { id: string; status: "DRAFT" | "FINAL" | "PAID"; pay?: PayInfo }) {
  const { pending, run } = useRun();
  const router = useRouter();
  return (
    <div className="flex gap-2">
      {status === "DRAFT" && (
        <>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => confirm("Xoá bảng lương nháp này?") && run(() => deletePayroll(id), "Đã xoá", () => router.push("/hr/payroll"))}>
            Xoá nháp
          </Button>
          <Button size="sm" disabled={pending} onClick={() => run(() => setPayrollStatus(id, "FINAL"), "Đã chốt — nhân viên xem được phiếu lương")}>
            Chốt bảng lương
          </Button>
        </>
      )}
      {status === "FINAL" && (
        <>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => setPayrollStatus(id, "DRAFT"), "Đã mở lại")}>
            Mở lại để sửa
          </Button>
          {pay ? (
            <PayPayrollDialog id={id} pay={pay} />
          ) : (
            <Button size="sm" disabled={pending} onClick={() => run(() => setPayrollStatus(id, "PAID"), "Đã đánh dấu đã trả lương")}>
              Đã trả lương
            </Button>
          )}
        </>
      )}
      {status === "PAID" && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => (!pay?.hasEntry || confirm("Bỏ đánh dấu đã trả? Phiếu chi lương trong Sổ quỹ sẽ bị xoá.")) && run(() => setPayrollStatus(id, "FINAL"), pay?.hasEntry ? "Đã bỏ đánh dấu trả — đã xoá phiếu chi" : "Đã bỏ đánh dấu trả")}>
          Bỏ đánh dấu đã trả
        </Button>
      )}
    </div>
  );
}

const PAYSLIP_FIELDS: { k: keyof Payslip; label: string; step?: string }[] = [
  { k: "unpaidDays", label: "Ngày nghỉ trừ lương", step: "0.5" },
  { k: "annualLeaveUsed", label: "Phép năm dùng trong tháng", step: "0.5" },
  { k: "annualLeaveBalance", label: "Phép năm còn lại", step: "0.5" },
  { k: "allowance", label: "Phụ cấp" },
  { k: "kpiBonus", label: "Thưởng KPI" },
  { k: "commission", label: "Hoa hồng" },
  { k: "socialReview", label: "Thưởng review MXH" },
  { k: "yearEndBonus", label: "Thưởng cuối năm" },
  { k: "otherTaxable", label: "Điều chỉnh khác (chịu thuế)" },
  { k: "otherNontaxable", label: "Điều chỉnh khác (không chịu thuế)" },
  { k: "pit", label: "Thuế TNCN" },
];

export function PayslipEditDialog({ p }: { p: Payslip }) {
  return (
    <ActionDialog
      trigger={
        <Button size="icon" variant="ghost" aria-label={`Sửa phiếu ${p.fullName}`}>
          <Pencil />
        </Button>
      }
      title={`Phiếu lương · ${p.fullName}`}
      description={`Lương thực tế = ${p.baseSalary.toLocaleString("vi-VN")} × ${p.salaryRate}% × công thực tế / ${p.normDays}. Bảo hiểm giữ nguyên: ${p.insurance.toLocaleString("vi-VN")}`}
      action={savePayslip.bind(null, p.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(err) => (
        <>
          {PAYSLIP_FIELDS.map((f) => (
            <Field htmlFor={`hr-${f.k}`} key={f.k} label={f.label} error={err[f.k]}>
              <Input id={`hr-${f.k}`} name={f.k} type="number" step={f.step ?? "1000"} defaultValue={Number(p[f.k] ?? 0)} />
            </Field>
          ))}
          <Field htmlFor="hr-note" label="Ghi chú" error={err.note} className="col-span-full">
            <Input id="hr-note" name="note" defaultValue={p.note} />
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

export function PrintButton() {
  return (
    <Button size="sm" variant="outline" onClick={() => window.print()} className="print:hidden">
      <Printer /> In / PDF
    </Button>
  );
}
