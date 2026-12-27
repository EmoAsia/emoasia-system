"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { findTaskBookings, saveTask, type TaskBooking } from "@/app/actions/work-tasks";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { TaskItem } from "@/lib/data/task-item";
import { WORK_TEAMS, WORK_TEAM_LABEL, type WorkTeam } from "@/lib/domain/work-task";
import { cn } from "@/lib/utils";

export interface TaskPeople {
  me: string;
  /** Team mình giao việc được cho người khác */
  manage: WorkTeam[];
  /** Team mình thấy mọi việc: tự nhận việc được */
  see: WorkTeam[];
  /** Người nhận được việc, theo team */
  people: Record<WorkTeam, { id: string; name: string }[]>;
}

/** Thêm / sửa việc. Người không quản lý chỉ chọn được mình */
export function TaskDialog({ p, t, team, trigger, open, onOpenChange }: { p: TaskPeople; t?: TaskItem; team: WorkTeam; trigger?: React.ReactNode; open?: boolean; onOpenChange?: (o: boolean) => void }) {
  return (
    <ActionDialog trigger={trigger} open={open} onOpenChange={onOpenChange} title={t ? "Sửa việc" : "Thêm việc"} action={saveTask.bind(null, t?.id ?? null)}
      againLabel={t ? undefined : "Lưu & thêm tiếp"} successMessage={t ? "Đã lưu" : "Đã thêm việc"} className="sm:max-w-lg" formClassName="grid-cols-2">
      {(e) => <Fields p={p} t={t} team={team} e={e} />}
    </ActionDialog>
  );
}

function Fields({ p, t, team: first, e }: { p: TaskPeople; t?: TaskItem; team: WorkTeam; e: Record<string, string> }) {
  const [team, setTeam] = useState<WorkTeam>(t?.team ?? first);
  const [who, setWho] = useState(t?.assigneeId ?? "");
  const manage = p.manage.includes(team);
  const list = manage ? p.people[team] : p.see.includes(team) ? p.people[team].filter((u) => u.id === p.me) : [];
  // Người đang phụ trách đã rời team vẫn hiện tên
  const people = t?.assigneeId && t.team === team && !list.some((u) => u.id === t.assigneeId) ? [...list, { id: t.assigneeId, name: t.assignee ?? "?" }] : list;
  return (
    <>
      <Field label="Tiêu đề" htmlFor="title" error={e.title} className="col-span-full"><Input id="title" name="title" required maxLength={200} defaultValue={t?.title} autoFocus={!t} /></Field>
      <Field label="Hạn" htmlFor="dueDate" error={e.dueDate} info="Ngày phải xong việc, không phải ngày khách đến."><Input id="dueDate" name="dueDate" type="date" defaultValue={t?.dueDate} /></Field>
      <Field label="Giờ" htmlFor="dueTime" error={e.dueTime}><Input id="dueTime" name="dueTime" type="time" defaultValue={t?.dueTime} /></Field>
      <Field label="Team" htmlFor="team" error={e.team}>
        <NativeSelect id="team" name="team" value={team} onChange={(x) => { setTeam(x.target.value as WorkTeam); setWho(""); }}>
          {WORK_TEAMS.map((x) => <option key={x} value={x}>{WORK_TEAM_LABEL[x]}</option>)}
        </NativeSelect>
      </Field>
      {people.length > 0 && (
        <Field label="Người phụ trách" htmlFor="assigneeId" error={e.assigneeId}>
          <NativeSelect id="assigneeId" name="assigneeId" value={who} onChange={(x) => setWho(x.target.value)}>
            <option value="">Chưa giao</option>
            {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </NativeSelect>
        </Field>
      )}
      <Field label="Booking" htmlFor="bookingFind" error={e.booking} className="col-span-full"><BookingField value={t?.trip?.kind === "booking" ? { id: t.trip.id, name: t.trip.name, ref: t.trip.ref } : undefined} /></Field>
      <Field label="Chi tiết" htmlFor="detail" error={e.detail} className="col-span-full"><Textarea id="detail" name="detail" rows={3} maxLength={2000} defaultValue={t?.detail} /></Field>
      <Field label="Link" htmlFor="link" error={e.link} className="col-span-full"><Input id="link" name="link" type="url" placeholder="https://" defaultValue={t?.link} /></Field>
    </>
  );
}

/** Tìm booking theo tên khách, số booking, code tour; gửi `booking` = id */
function BookingField({ value }: { value?: TaskBooking }) {
  const [sel, setSel] = useState(value);
  const [text, setText] = useState("");
  const [found, setFound] = useState<TaskBooking[]>();
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    if (text.trim().length < 2) { setFound(undefined); return; }
    const id = setTimeout(() => { findTaskBookings(text).then((r) => { if (n === seq.current) setFound(r); }, () => { if (n === seq.current) setFound([]); }); }, 250);
    return () => clearTimeout(id);
  }, [text]);
  const pick = (b: TaskBooking) => { setSel(b); setText(""); setFound(undefined); };
  if (sel) return (
    <div className="flex min-h-9 items-center gap-2 rounded-md border bg-card py-1 pr-1 pl-3 text-sm">
      <input type="hidden" name="booking" value={sel.id} />
      <span className="min-w-0 flex-1 truncate" title={`${sel.name} · ${sel.ref}`}><b className="font-medium">{sel.name}</b> <span className="text-muted-foreground">{sel.ref}</span></span>
      <Button type="button" size="icon" variant="ghost" className="size-7" aria-label="Bỏ booking" onClick={() => setSel(undefined)}><X className="size-4" /></Button>
    </div>
  );
  return (
    <div>
      <input type="hidden" name="booking" value="" />
      <Input id="bookingFind" value={text} onChange={(x) => setText(x.target.value)} placeholder="Tên khách, số booking, code tour" autoComplete="off"
        onKeyDown={(x) => { if (x.key === "Enter") { x.preventDefault(); if (found?.[0]) pick(found[0]); } }} />
      {found && (
        <div className={cn("mt-1 max-h-48 overflow-y-auto rounded-md border bg-card text-sm", !found.length && "px-3 py-2 text-muted-foreground")}>
          {found.length ? found.map((b) => (
            <button key={b.id} type="button" onClick={() => pick(b)} className="block w-full border-t px-3 py-2 text-left first:border-t-0 hover:bg-muted">
              <span className="block truncate font-medium">{b.name}</span><span className="block truncate text-xs text-muted-foreground">{b.ref}</span>
            </button>
          )) : "Không có booking khớp"}
        </div>
      )}
    </div>
  );
}
