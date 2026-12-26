"use client";

import { Plus, Trash2 } from "lucide-react";
import { deleteHolidayWork, saveHolidayWork } from "@/app/actions/hr-schedule";
import { ActionDialog } from "@/components/action-dialog";
import { confirmDialog } from "@/components/confirm-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtDate } from "@/lib/domain/dates";
import { useRun } from "./hr-client";

/** Quản lý ghi người đi làm ngày lễ */
export function HolidayWorkDialog({ people, days }: { people: { id: string; name: string }[]; days: { date: string; name: string }[] }) {
  return (
    <ActionDialog trigger={<Button size="sm" variant="outline"><Plus /> Ghi ngày làm</Button>} title="Làm ngày lễ" action={saveHolidayWork} againLabel="Lưu & thêm tiếp" formClassName="sm:grid-cols-2">
      {(err) => (
        <>
          <Field htmlFor="hw-employeeId" label="Nhân viên" error={err.employeeId} className="col-span-full">
            <NativeSelect id="hw-employeeId" name="employeeId" required defaultValue=""><option value="" disabled>Chọn nhân viên</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</NativeSelect>
          </Field>
          <Field htmlFor="hw-date" label="Ngày lễ" error={err.date}>
            <NativeSelect id="hw-date" name="date" defaultValue={days[0]?.date}>{days.map((d) => <option key={d.date} value={d.date}>{fmtDate(d.date)} · {d.name}</option>)}</NativeSelect>
          </Field>
          <Field htmlFor="hw-days" label="Số công" error={err.days}>
            <NativeSelect id="hw-days" name="days" defaultValue="1"><option value="1">Cả ngày</option><option value="0.5">Nửa ngày</option></NativeSelect>
          </Field>
          <Field htmlFor="hw-note" label="Ghi chú" error={err.note} className="col-span-full"><Input id="hw-note" name="note" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteHolidayWorkButton({ id, label }: { id: string; label: string }) {
  const { pending, run } = useRun();
  return <Button size="icon" variant="ghost" className="size-7" disabled={pending} aria-label={`Xoá ngày làm của ${label}`} onClick={() => confirmDialog(`Xoá ngày làm lễ của ${label}?`, "Xoá").then((ok) => { if (ok) run(() => deleteHolidayWork(id), "Đã xoá"); })}><Trash2 /></Button>;
}
