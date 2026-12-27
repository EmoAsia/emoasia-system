"use client";

import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { patchTask } from "@/app/actions/work-tasks";
import { Pill } from "@/components/lean";
import { useRun } from "@/components/use-run";
import type { TaskItem } from "@/lib/data/task-item";
import { fmtDate, vnDay } from "@/lib/domain/dates";
import { WORK_TEAM_LABEL, dueText, taskGroup } from "@/lib/domain/work-task";
import { cn } from "@/lib/utils";

/** Các mảnh của một dòng việc, dùng chung cho bảng, thẻ điện thoại (`tasks-client.tsx`) và panel booking */

/** Ô tick xong / mở lại: đổi ngay trên màn, server báo lỗi thì trả lại. Vùng chạm 44px trên điện thoại */
export function TaskTick({ t, className }: { t: TaskItem; className?: string }) {
  const [pending, run] = useRun();
  const [now, setNow] = useState<boolean>();
  const done = now ?? t.status === "DONE";
  const set = (on: boolean) => {
    setNow(on);
    run(async () => {
      try {
        const r = await patchTask(t.id, { status: on ? "DONE" : "TODO" });
        if (r.error) toast.error(r.error);
        else if (on) toast.success("Đã xong", { description: t.title, action: { label: "Mở lại", onClick: () => run(async () => { const x = await patchTask(t.id, { status: t.status === "DOING" ? "DOING" : "TODO" }); if (x.error) toast.error(x.error); }) } });
      } finally { setNow(undefined); }
    });
  };
  return (
    <label className={cn("flex size-11 shrink-0 cursor-pointer items-center justify-center md:size-8", className)}>
      <input type="checkbox" checked={done} disabled={pending || !t.canEdit} title={t.canEdit ? undefined : "Chỉ xem: việc của người khác"} onChange={(e) => set(e.target.checked)} aria-label={`${done ? "Mở lại" : "Xong"}: ${t.title}`} className="size-[18px] cursor-pointer accent-primary disabled:cursor-default disabled:opacity-60" />
    </label>
  );
}

/** Tiêu đề + chi tiết (gọn 3 dòng, bấm để xem hết) */
export function TaskText({ t, team }: { t: TaskItem; team?: string }) {
  const [full, setFull] = useState(false);
  return (
    <div className="min-w-0 text-sm whitespace-normal">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={cn("min-w-0 font-medium break-words", t.status === "DONE" && "text-muted-foreground")}>{t.title}</span>
        {t.status === "DOING" && <Pill tone="blue">Đang làm</Pill>}
        {team && <Pill>{team}</Pill>}
      </div>
      {t.detail && (
        <button type="button" aria-expanded={full} onClick={() => setFull(!full)} className="mt-0.5 block w-full text-left text-muted-foreground">
          <span className={cn("break-words whitespace-pre-line", !full && "line-clamp-3")}>{t.detail}</span>
        </button>
      )}
    </div>
  );
}

export function TaskLink({ t }: { t: TaskItem }) {
  return t.link ? <a href={t.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">Mở link<ExternalLink className="size-3" /></a> : null;
}

/** Đoàn: tên khách, code tour, ngày đến, link phiếu */
export function TaskTrip({ t }: { t: TaskItem }) {
  return (
    <div className="min-w-0 text-xs text-muted-foreground">
      {t.trip && <>
        <Link href={t.trip.href} className="block truncate text-sm font-medium text-foreground hover:underline" title={t.trip.name}>{t.trip.name}</Link>
        <div className="truncate font-mono text-[11px]" title={t.trip.ref}>{t.trip.ref}</div>
      </>}
      {(t.trip?.start || t.link) && <div className="flex flex-wrap gap-x-2">{t.trip?.start && <span>đến {fmtDate(t.trip.start)}</span>}<TaskLink t={t} /></div>}
    </div>
  );
}

export function TaskDue({ t, today }: { t: TaskItem; today: string }) {
  if (t.status === "DONE") return <span className="text-muted-foreground tabular-nums">{t.doneAt ? fmtDate(vnDay(t.doneAt)).slice(0, 5) : ""}</span>;
  const g = taskGroup(t.dueDate, today);
  return <span className={cn("tabular-nums", g === "LATE" ? "text-rose-700" : g === "TODAY" ? "text-amber-700" : "text-muted-foreground")}>{dueText(t, today)}</span>;
}

export const TaskWho = ({ t }: { t: TaskItem }) => <span className={t.assignees.length ? "text-muted-foreground" : "text-amber-700"}>{t.assignees.map((u) => u.name).join(", ") || "Chưa giao"}</span>;

/** Việc còn mở của booking ở panel phải */
export function PanelTasks({ tasks, today }: { tasks: TaskItem[]; today: string }) {
  // Có việc của cả hai team, hoặc việc chỉ xem → ghi rõ việc của ai
  const mixed = new Set(tasks.map((t) => t.team)).size > 1 || tasks.some((t) => !t.canEdit);
  return (
    <div className="text-sm">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="font-medium">Công việc <span className="font-normal text-muted-foreground">{tasks.length}</span></h3>
        <Link href="/tasks" className="text-primary underline-offset-4 hover:underline">Mở Công việc</Link>
      </div>
      <div className="-ml-2">
        {tasks.map((t) => (
          <div key={t.id} className="flex items-start gap-1 border-t py-1 first:border-t-0">
            <TaskTick t={t} />
            <div className="min-w-0 flex-1 py-1.5">
              <TaskText t={t} team={mixed ? WORK_TEAM_LABEL[t.team] : undefined} />
              <div className="mt-0.5 flex flex-wrap gap-x-3"><TaskDue t={t} today={today} /><TaskWho t={t} /><TaskLink t={t} /></div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
