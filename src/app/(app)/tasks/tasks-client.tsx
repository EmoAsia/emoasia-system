"use client";

import { MoreHorizontal, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { patchTask, removeTask } from "@/app/actions/work-tasks";
import { confirmDialog } from "@/components/confirm-dialog";
import { NativeSelect } from "@/components/form-field";
import { FilterChips, ListBox, Section } from "@/components/lean";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useRun } from "@/components/use-run";
import type { TaskItem } from "@/lib/data/task-item";
import { TASK_GROUPS, WORK_TEAM_LABEL, taskGroup, type WorkTeam } from "@/lib/domain/work-task";
import { textMatcher } from "@/lib/search-text";
import { TaskDialog, type TaskPeople } from "./task-form";
import { TaskLine } from "./task-line";

export function AddTaskButton({ p, team }: { p: TaskPeople; team: WorkTeam }) {
  return <TaskDialog p={p} team={team} trigger={<Button size="sm"><Plus /> Thêm việc</Button>} />;
}

export function TaskList({ open, done, p, team, today }: { open: TaskItem[]; done: TaskItem[]; p: TaskPeople; team: WorkTeam; today: string }) {
  const [view, setView] = useState<"open" | "done">("open");
  const [who, setWho] = useState("");
  const [find, setFind] = useState("");
  const [edit, setEdit] = useState<TaskItem>();
  // Lọc theo người chỉ có ích khi thấy việc của người khác
  const people = useMemo(() => {
    const m = new Map([...open, ...done].flatMap((t) => (t.assigneeId && t.assigneeId !== p.me ? [[t.assigneeId, t.assignee ?? "?"] as const] : [])));
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
  }, [open, done, p.me]);
  const pass = useMemo(() => {
    const hit = textMatcher(find);
    return (t: TaskItem) => (!who || (who === "none" ? !t.assigneeId : t.assigneeId === who)) && hit([t.title, t.detail, t.trip?.name, t.trip?.ref, t.assignee].filter(Boolean).join(" "));
  }, [who, find]);
  const left = open.filter(pass), finished = done.filter(pass);
  const line = (t: TaskItem) => <TaskLine key={t.id} t={t} today={today} showTeam={t.team !== team} menu={<RowMenu t={t} p={p} onEdit={() => setEdit(t)} />} />;
  const empty = (text: string) => <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{find || who ? "Không có việc khớp bộ lọc" : text}</p>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <FilterChips label="Trạng thái" value={view} onChange={setView} chips={[{ id: "open", label: "Còn lại", count: left.length }, { id: "done", label: "Xong 30 ngày qua", count: finished.length }]} />
        <div className="flex w-full gap-2 sm:ml-auto sm:w-auto">
          {(p.see.length > 0) && (
            <NativeSelect aria-label="Người phụ trách" value={who} onChange={(e) => setWho(e.target.value)} className="min-w-0 flex-1 sm:w-44 sm:flex-none">
              <option value="">Mọi người</option>
              <option value={p.me}>Của tôi</option>
              <option value="none">Chưa giao</option>
              {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </NativeSelect>
          )}
          <Input type="search" aria-label="Tìm việc" placeholder="Tìm việc, khách, code tour" value={find} onChange={(e) => setFind(e.target.value)} className="min-w-0 flex-1 sm:w-60 sm:flex-none" />
        </div>
      </div>
      {view === "done" ? (finished.length ? <ListBox>{finished.map(line)}</ListBox> : empty("Chưa có việc nào xong trong 30 ngày qua"))
        : left.length ? TASK_GROUPS.map((g) => {
          const xs = left.filter((t) => taskGroup(t.dueDate, today) === g.id);
          return xs.length > 0 && <Section key={g.id} title={g.label} count={xs.length}><ListBox>{xs.map(line)}</ListBox></Section>;
        }) : empty("Không còn việc nào")}
      {edit && <TaskDialog key={edit.id} p={p} t={edit} team={edit.team} open onOpenChange={(o) => { if (!o) setEdit(undefined); }} />}
    </div>
  );
}

function RowMenu({ t, p, onEdit }: { t: TaskItem; p: TaskPeople; onEdit: () => void }) {
  const [pending, run] = useRun();
  const act = (fn: () => Promise<{ error?: string }>, ok: string) => run(async () => { const r = await fn(); if (r.error) toast.error(r.error); else toast.success(ok); });
  const other: WorkTeam = t.team === "OPS" ? "SALES" : "OPS";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" disabled={pending} aria-label={`Thao tác: ${t.title}`} className="size-11 shrink-0 md:size-9"><MoreHorizontal /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onEdit}>Sửa</DropdownMenuItem>
        {t.status !== "DONE" && !t.assigneeId && p.see.includes(t.team) && <DropdownMenuItem onSelect={() => act(() => patchTask(t.id, { take: true }), "Đã nhận việc")}>Nhận việc</DropdownMenuItem>}
        {t.status === "TODO" && <DropdownMenuItem onSelect={() => act(() => patchTask(t.id, { status: "DOING" }), "Đang làm")}>Đang làm</DropdownMenuItem>}
        {t.status === "DOING" && <DropdownMenuItem onSelect={() => act(() => patchTask(t.id, { status: "TODO" }), "Cần làm")}>Cần làm</DropdownMenuItem>}
        {t.status !== "DONE" && (
          <DropdownMenuItem onSelect={async () => {
            if (await confirmDialog(`Chuyển sang ${WORK_TEAM_LABEL[other]}? ${t.title}${t.assignee ? `\n${t.assignee} không còn phụ trách việc này.` : ""}`, "Chuyển")) act(() => patchTask(t.id, { team: other }), `Đã chuyển sang ${WORK_TEAM_LABEL[other]}`);
          }}>Chuyển sang {WORK_TEAM_LABEL[other]}</DropdownMenuItem>
        )}
        {t.canDelete && <><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={async () => { if (await confirmDialog(`Xoá việc này? ${t.title}`, "Xoá")) act(() => removeTask(t.id), "Đã xoá"); }}>Xoá</DropdownMenuItem></>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
