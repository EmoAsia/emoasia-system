"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  addLeaveAdjustment, cancelLeave, decideLeave, deleteLeaveAdjustment, deleteSalary, employeeProfile, requestLeave, saveEmployee, saveSalary,
} from "@/app/actions/hr";
import { ActionDialog, toastNotice } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRun as useSafeRun } from "@/components/use-run";
import { fmtDate, fmtMonth, todayISO, vnDay } from "@/lib/domain/dates";
import { probationEndOf, saturdayPlan, type WorkCalendar } from "@/lib/hr/calendar";
import type { EmployeeProfile } from "@/lib/hr/contract";
import { DEPARTMENT_LABEL, DEPARTMENTS, LEAVE_LIMIT, LEAVE_TYPES, leaveTypeText, type Employee, type LeaveAdjustment, type LeaveType, type SalaryLevel } from "@/lib/hr/domain";
import { leaveUsable, partDays, planLeave, type LeaveBook } from "@/lib/hr/leave";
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

/** Người xin nghỉ, kèm dữ liệu để form tự tính số ngày và số phép còn dùng được */
export interface LeavePerson { id: string; userId?: string; fullName: string; book: LeaveBook }

export function LeaveRequestDialog({ me, employees, people, cal, defaultOpen }: {
  /** Tự xin nghỉ */
  me?: LeavePerson;
  /** Quản lý tạo hộ: danh sách chọn */
  employees?: LeavePerson[];
  /** Người thay (nhân viên có tài khoản) */
  people: { userId: string; fullName: string }[];
  cal: WorkCalendar;
  defaultOpen?: boolean;
}) {
  const [v, setV] = useState({ emp: "", type: "ANNUAL" as LeaveType, s: "", e: "", part: "", sh: false, eh: false });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const who = me ?? employees?.find((x) => x.id === v.emp);
  const oneDay = !!v.s && v.e === v.s;
  // Một ngày: nghỉ chiều = bắt đầu từ buổi chiều, nghỉ sáng = kết thúc buổi sáng (cách lưu của đơn)
  const startHalf = oneDay ? v.part === "PM" : v.sh, endHalf = oneDay ? v.part === "AM" : v.eh;
  const book = who?.book, range = !!v.s && v.e >= v.s;
  const parts = useMemo(() => (book && range ? planLeave(cal, book, { type: v.type, startDate: v.s, endDate: v.e, startHalf, endHalf }) : []), [cal, book, range, v.type, v.s, v.e, startHalf, endHalf]);
  const usable = useMemo(() => (book && v.type === "ANNUAL" ? leaveUsable(cal, book, v.s || todayISO()) : 0), [cal, book, v.type, v.s]);
  const days = parts.reduce((t, p) => t + p.days, 0), unpaid = v.type === "ANNUAL" ? partDays(parts, "UNPAID") : 0;
  // Thứ 7 của tháng chưa đăng ký: chưa biết có phải đi làm không
  const openSat = book && range && [v.s.slice(0, 7), v.e.slice(0, 7)].some((m) => saturdayPlan(cal, book.employee, m).picked === undefined);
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
            hint={v.type === "ANNUAL" && who ? `Dùng được ${num(usable)} ngày phép${v.s ? ` tại ${fmtDate(v.s)}` : ""}` : limit && days > limit ? <span className="text-amber-700">Luật cho {limit} ngày hưởng lương, đơn này {num(days)} ngày</span> : undefined}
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
          {range && who && (
            <p className="col-span-full text-sm" aria-live="polite">
              Số ngày nghỉ: <b>{num(days)}</b>
              {unpaid > 0 && <b className="text-amber-700"> · {days > unpaid ? `${num(days - unpaid)} ngày phép năm, ` : ""}{num(unpaid)} ngày không lương</b>}
              <span className="text-muted-foreground"> (không tính Chủ nhật, ngày lễ, thứ 7 nghỉ{openSat ? "; thứ 7 chưa đăng ký tính sau khi đăng ký" : ""})</span>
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

export function AdjustmentDialog({ employee, years, left, rows }: { employee: { id: string; fullName: string }; years: { year: number; expiry: string }[]; left: number; rows: (LeaveAdjustment & { by?: string })[] }) {
  const { pending, run } = useRun();
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="ghost">± Phép</Button>}
      title={`Điều chỉnh phép năm · ${employee.fullName}`}
      info="Số dư ban đầu, phép thưởng… Số âm để trừ. Phép còn của năm trước ghi vào năm đó: app tự chuyển sang năm sau, dùng tới hết hạn."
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
          <p className="col-span-full text-sm">Phép còn hôm nay: <b>{num(left)}</b> ngày</p>
          <Field htmlFor="hr-year" label="Phép của năm" error={err.year}>
            <NativeSelect id="hr-year" name="year" defaultValue={years[0]?.year}>{years.map((y) => <option key={y.year} value={y.year}>{y.year} (dùng tới {fmtDate(y.expiry)})</option>)}</NativeSelect>
          </Field>
          <Field htmlFor="hr-days" label="Số ngày" error={err.days}><Input id="hr-days" name="days" type="number" step="0.5" required /></Field>
          <Field htmlFor="hr-note" label="Lý do" error={err.note} className="col-span-full"><Input id="hr-note" name="note" required /></Field>
        </>
      )}
    </ActionDialog>
  );
}

/* ---------------- Hồ sơ nhân viên ---------------- */

const Head = ({ children, info }: { children: string; info?: string }) => <h4 className="col-span-full mt-2 flex items-center border-b pb-1 text-sm font-semibold first:mt-0">{children}{info && <InfoTip>{info}</InfoTip>}</h4>;

/** Thông tin cá nhân: tải khi mở form, có số CCCD và số tài khoản nên không gửi kèm danh sách nhân viên. Chưa tải xong thì không có ô nào để không ghi đè trống */
function PersonalFields({ employeeId, err }: { employeeId?: string; err: Record<string, string> }) {
  const [p, setP] = useState<EmployeeProfile | undefined>(employeeId ? undefined : {}), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!employeeId) return;
    let on = true;
    employeeProfile(employeeId).then((r) => { if (on) { if ("error" in r) setFailed(true); else setP(r); } }, () => on && setFailed(true));
    return () => { on = false; };
  }, [employeeId]);
  if (!p) return <p className="col-span-full text-sm text-muted-foreground" role="status">{failed ? "Không tải được thông tin cá nhân. Lưu lúc này thì phần cá nhân giữ nguyên." : "Đang tải thông tin cá nhân…"}</p>;
  // Đã lưu mà không đọc được (bản thử không có khoá): không cho ô trống để khỏi xoá nhầm
  const secret = (id: string, name: "idNumber" | "bankAccount", label: string) => (
    <Field htmlFor={id} label={label} error={err[name]} info="Lưu mã hoá, chỉ Quản lý và Quản trị thấy đủ">
      {p.locked && !p[name] ? <p className="text-sm text-muted-foreground">Bản thử không đọc được số đã lưu</p> : <Input id={id} name={name} autoComplete="off" defaultValue={p[name]} />}
    </Field>
  );
  return (
    <>
      <Field htmlFor="hr-birthDate" label="Ngày sinh" error={err.birthDate}><Input id="hr-birthDate" name="birthDate" type="date" defaultValue={p.birthDate} /></Field>
      <Field htmlFor="hr-gender" label="Giới tính" error={err.gender}><NativeSelect id="hr-gender" name="gender" defaultValue={p.gender ?? ""}><option value="">Chưa có</option><option value="M">Nam</option><option value="F">Nữ</option></NativeSelect></Field>
      {secret("hr-idNumber", "idNumber", "Số CCCD")}
      <Field htmlFor="hr-idIssuedOn" label="Ngày cấp CCCD" error={err.idIssuedOn}><Input id="hr-idIssuedOn" name="idIssuedOn" type="date" defaultValue={p.idIssuedOn} /></Field>
      <Field htmlFor="hr-phone" label="Điện thoại" error={err.phone}><Input id="hr-phone" name="phone" inputMode="tel" defaultValue={p.phone} /></Field>
      <Field htmlFor="hr-address" label="Nơi cư trú" error={err.address}><Input id="hr-address" name="address" defaultValue={p.address} /></Field>
      <Field htmlFor="hr-taxCode" label="Mã số thuế" error={err.taxCode}><Input id="hr-taxCode" name="taxCode" inputMode="numeric" defaultValue={p.taxCode} /></Field>
      <Field htmlFor="hr-socialInsuranceNo" label="Số sổ BHXH" error={err.socialInsuranceNo}><Input id="hr-socialInsuranceNo" name="socialInsuranceNo" inputMode="numeric" defaultValue={p.socialInsuranceNo} /></Field>
      {secret("hr-bankAccount", "bankAccount", "Số tài khoản")}
    </>
  );
}

function SalaryFields({ level, err }: { level?: SalaryLevel; err: Record<string, string> }) {
  return (
    <>
      <Field htmlFor="hr-baseSalary" label="Lương cơ bản" error={err.baseSalary}><MoneyInput id="hr-baseSalary" name="baseSalary" required defaultValue={level?.baseSalary} /></Field>
      <Field htmlFor="hr-insuranceBase" label="Lương đóng bảo hiểm" error={err.insuranceBase} info="Trống = chưa đóng bảo hiểm"><MoneyInput id="hr-insuranceBase" name="insuranceBase" defaultValue={level?.insuranceBase} /></Field>
      <Field htmlFor="hr-allowance" label="Phụ cấp cố định" error={err.allowance} info="Đủ công nhận đủ; nghỉ không lương hoặc làm chưa đủ tháng thì tính theo công thực tế"><MoneyInput id="hr-allowance" name="allowance" defaultValue={level?.allowance || undefined} /></Field>
      <Field htmlFor="hr-allowanceNontax" label="Phụ cấp miễn thuế" error={err.allowanceNontax} info="Phần nằm trong phụ cấp cố định không tính thuế TNCN, vd. tiền ăn giữa ca tới 1.200.000 / tháng"><MoneyInput id="hr-allowanceNontax" name="allowanceNontax" defaultValue={level?.allowanceNontax || undefined} /></Field>
      <Field htmlFor="hr-allowanceNote" label="Phụ cấp gồm" error={err.allowanceNote} info="Ghi vào hợp đồng, vd. tiền ăn giữa ca 730.000, điện thoại 300.000" className="col-span-full"><Input id="hr-allowanceNote" name="allowanceNote" defaultValue={level?.allowanceNote} /></Field>
    </>
  );
}

/** Ngày vào làm + thử việc: hồ sơ mới tự điền hết thử việc theo quy định, sửa tay rồi thì thôi */
function ProbationFields({ e, err, probation }: { e?: Employee; err: Record<string, string>; probation: { days: number; pct: number } }) {
  const [start, setStart] = useState(e?.startDate ?? ""), [own, setOwn] = useState<string | undefined>(e ? (e.probationEnd ?? "") : undefined);
  const end = own ?? (start ? (probationEndOf(start, probation.days) ?? "") : "");
  return (
    <>
      <Field htmlFor="hr-startDate" label="Ngày vào làm" error={err.startDate} info="Tháng đầu trả lương từ ngày này"><Input id="hr-startDate" name="startDate" type="date" value={start} onChange={(x) => setStart(x.target.value)} /></Field>
      <Field htmlFor="hr-endDate" label="Ngày làm cuối" error={err.endDate} info="Điền khi nghỉ việc: lương tính tới ngày này, thêm tiền phép chưa nghỉ; hoa hồng tour về sau vẫn trả ở các kỳ lương tiếp theo"><Input id="hr-endDate" name="endDate" type="date" defaultValue={e?.endDate} /></Field>
      <Field htmlFor="hr-probationEnd" label="Hết thử việc" error={err.probationEnd} info={`Hồ sơ mới tự điền ${probation.days} ngày tính cả ngày vào làm, sửa được. Hưởng mức thử việc tới hết ngày này, sau đó đủ lương và bắt đầu được cộng phép năm. Trống = không thử việc`}><Input id="hr-probationEnd" name="probationEnd" type="date" value={end} onChange={(x) => setOwn(x.target.value)} /></Field>
      <Field htmlFor="hr-probationRate" label="Lương thử việc (%)" error={err.probationRate}><Input id="hr-probationRate" name="probationRate" type="number" min="0" max="100" defaultValue={e?.probationRate ?? probation.pct} /></Field>
    </>
  );
}

export function EmployeeDialog({ employee: e, users, people, probation }: { employee?: Employee; users: { id: string; name: string; email: string }[]; people: { id: string; fullName: string }[]; probation: { days: number; pct: number } }) {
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
          <Head>Công việc</Head>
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
          <Field htmlFor="hr-managerId" label="Quản lý trực tiếp" error={err.managerId} info="Ghi vào hợp đồng" className="col-span-full">
            <NativeSelect id="hr-managerId" name="managerId" defaultValue={e?.managerId ?? ""}>
              <option value="">Không có</option>
              {people.filter((p) => p.id !== e?.id).map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </NativeSelect>
          </Field>
          <ProbationFields e={e} err={err} probation={probation} />
          <Head>Lương, thuế</Head>
          {!e && <SalaryFields err={err} />}
          <Field htmlFor="hr-taxMethod" label="Thuế TNCN" error={err.taxMethod} info="Luỹ tiến: hợp đồng từ 3 tháng. Khấu trừ 10%: thử việc ký riêng hoặc hợp đồng dưới 3 tháng, từ 5.000.000 mỗi lần trả. Không khấu trừ: có cam kết thu nhập">
            <NativeSelect id="hr-taxMethod" name="taxMethod" defaultValue={e?.taxMethod ?? "PROGRESSIVE"}>
              {TAX_METHODS.map((t) => <option key={t} value={t}>{TAX_METHOD_LABEL[t]}</option>)}
            </NativeSelect>
          </Field>
          <Field htmlFor="hr-dependents" label="Người phụ thuộc" error={err.dependents}><Input id="hr-dependents" name="dependents" type="number" min="0" defaultValue={e?.dependents ?? 0} /></Field>
          <label className="col-span-full flex items-center gap-2 text-sm">
            <input type="checkbox" name="kpiEligible" defaultChecked={e?.kpiEligible ?? false} /> Được thưởng KPI doanh thu
          </label>
          <Head info="Dùng cho hợp đồng và chuyển lương">Cá nhân</Head>
          <PersonalFields employeeId={e?.id} err={err} />
          <Field htmlFor="hr-bankName" label="Ngân hàng" error={err.bankName}><Input id="hr-bankName" name="bankName" defaultValue={e?.bankName} /></Field>
          <Field htmlFor="hr-bankHolder" label="Chủ tài khoản" error={err.bankHolder} info="Trống = họ tên nhân viên"><Input id="hr-bankHolder" name="bankHolder" defaultValue={e?.bankHolder} /></Field>
          <Field htmlFor="hr-note" label="Ghi chú" error={err.note} className="col-span-full"><Textarea id="hr-note" name="note" rows={2} defaultValue={e?.note} /></Field>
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
                    {[l.insuranceBase ? `BH ${l.insuranceBase.toLocaleString("vi-VN")}` : "Chưa đóng BH", l.allowance ? `Phụ cấp ${l.allowance.toLocaleString("vi-VN")}${l.allowanceNote ? ` (${l.allowanceNote})` : ""}` : "", l.note].filter(Boolean).join(" · ")}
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
