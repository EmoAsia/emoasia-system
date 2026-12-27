"use client";

import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { patchTask } from "@/app/actions/work-tasks";
import { Pill } from "@/components/lean";
import { useRun } from "@/components/use-run";
import type { TaskItem } from "@/lib/data/task-item";
import { fmtDate } from "@/lib/domain/dates";
import { WORK_TEAM_LABEL, dueText, taskGroup } from "@/lib/domain/work-task";
import { cn } from "@/lib/utils";

/** Một dòng việc: ô tick · nội dung · hạn, người phụ trách. Dùng ở trang Công việc và panel booking (`narrow`) */
export function TaskLine({ t, today, showTeam, narrow, menu }: { t: TaskItem; today: string; showTeam?: boolean; narrow?: boolean; menu?: React.ReactNode }) {
  const [pending, run] = useRun();
  // Tick là đổi ngay trên màn, server báo lỗi thì trả lại
  const [now, setNow] = useState<boolean>();
  /** Chi tiết dài bị gọn còn 3 dòng: bấm để xem hết */
  const [full, setFull] = useState(false);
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
  const g = taskGroup(t.dueDate, today);
  const due = done ? (t.doneAt ? `Xong ${fmtDate(vn(t.doneAt)).slice(0, 5)}${t.doneBy ? ` · ${t.doneBy}` : ""}` : "") : dueText(t, today);
  return (
    <div className={cn("flex items-start gap-1 border-t py-1 pr-2 first:border-t-0", narrow ? "" : "pl-1 hover:bg-muted/40 md:pl-2", pending && "opacity-60")}>
      {/* Vùng chạm 44px trên điện thoại */}
      <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center md:size-9">
        <input type="checkbox" checked={done} disabled={pending} onChange={(e) => set(e.target.checked)} aria-label={`${done ? "Mở lại" : "Xong"}: ${t.title}`} className="size-[18px] cursor-pointer accent-primary" />
      </label>
      <div className={cn("grid min-w-0 flex-1 gap-x-4 gap-y-0.5 py-2 text-sm", !narrow && "md:grid-cols-[minmax(0,1fr)_11rem_10rem] md:py-1.5")}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn("min-w-0 font-medium break-words", done && "text-muted-foreground line-through")}>{t.title}</span>
            {t.status === "DOING" && !done && <Pill tone="blue">Đang làm</Pill>}
            {showTeam && <Pill>{WORK_TEAM_LABEL[t.team]}</Pill>}
          </div>
          {t.detail && (
            <button type="button" aria-expanded={full} onClick={() => setFull(!full)} className="mt-0.5 block w-full text-left text-muted-foreground">
              <span className={cn("break-words whitespace-pre-line", !full && "line-clamp-3")}>{t.detail}</span>
            </button>
          )}
          {(t.trip || t.link) && (
            <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px]">
              {t.trip && <Link href={t.trip.href} className="min-w-0 break-all text-primary underline-offset-4 hover:underline">{t.trip.ref}</Link>}
              {t.trip?.start && <span className="text-muted-foreground">{t.trip.name} · đến {fmtDate(t.trip.start)}</span>}
              {t.link && <a href={t.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">Mở link<ExternalLink className="size-3" /></a>}
            </div>
          )}
        </div>
        <div className={cn("flex flex-wrap gap-x-3", !narrow && "md:contents")}>
          <span className={cn("tabular-nums empty:hidden", !done && g === "LATE" ? "text-rose-700" : !done && g === "TODAY" ? "text-amber-700" : "text-muted-foreground", !narrow && "md:text-right md:empty:block")}>{due}</span>
          <span className={cn("truncate", t.assignee ? "text-muted-foreground" : "text-amber-700")}>{t.assignee ?? "Chưa giao"}</span>
        </div>
      </div>
      {menu}
    </div>
  );
}

/** Mốc giờ UTC → ngày Việt Nam */
const vn = (ts: string) => new Date(new Date(ts).getTime() + 7 * 3600_000).toISOString().slice(0, 10);

/** Việc còn mở của booking ở panel phải */
export function PanelTasks({ tasks, today }: { tasks: TaskItem[]; today: string }) {
  return (
    <div className="text-sm">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="font-medium">Công việc <span className="font-normal text-muted-foreground">{tasks.length}</span></h3>
        <Link href="/tasks" className="text-primary underline-offset-4 hover:underline">Mở Công việc</Link>
      </div>
      <div className="-ml-3">{tasks.map((t) => <TaskLine key={t.id} t={t} today={today} narrow />)}</div>
    </div>
  );
}
