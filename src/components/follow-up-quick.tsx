"use client";

import { useState } from "react";
import { Check, Star } from "lucide-react";
import { toast } from "sonner";
import { markFollowedUp, rescheduleFollowUp, setRequestPriority, undoRequestWork, type WorkResult } from "@/app/actions/request-work";
import { Chip } from "@/components/chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useRun } from "@/components/use-run";
import { addDays, fmtDate } from "@/lib/domain/dates";
import { NEXT_PRESETS } from "@/lib/domain/follow-up";
import { cn } from "@/lib/utils";

/** Báo kết quả của thao tác nhanh, kèm Hoàn tác. Trả true khi xong */
export function workToast(r: WorkResult, done: string): boolean {
  if (r.error || !r.ok) {
    toast.error(r.error ?? "Không lưu được");
    return false;
  }
  toast.success(done, {
    description: r.skipped ? `${r.skipped} request bỏ qua (đã đóng hoặc không có quyền)` : undefined,
    action: r.batch ? { label: "Hoàn tác", onClick: () => void undoRequestWork(r.batch!).then((u) => (u.error ? toast.error(u.error) : toast.success("Đã hoàn tác"))) } : undefined,
  });
  return true;
}

/** Đã follow-up, một lần bấm: ghi ngày hôm nay, hẹn lần sau theo ngày đến của khách */
export function FollowedUpButton({ requestId, name, first, className }: { requestId: string; name: string; /** Request mới: lần liên hệ đầu */ first?: boolean; className?: string }) {
  const [pending, start] = useRun();
  const label = first ? "Đã liên hệ" : "Đã follow-up";
  return (
    <Button
      size="sm"
      variant="outline"
      className={cn("h-7 px-2 text-xs", className)}
      disabled={pending}
      aria-label={`${label}: ${name}`}
      title={`Ghi ${label.toLowerCase()} hôm nay, tự hẹn lần sau`}
      onClick={() => start(async () => { const r = await markFollowedUp([requestId]); workToast(r, `${name}: ${label.toLowerCase()}${r.next ? ` · hẹn ${fmtDate(r.next)}` : ""}`); })}
    >
      <Check className="size-3.5" /> {label}
    </Button>
  );
}

/** Dời hẹn follow-up: bấm vào ngày hẹn để chọn ngày khác, không phải ghi thành một lần follow-up */
export function ReschedulePopover({ requestId, name, value, today, children, className }: {
  requestId: string;
  name: string;
  value?: string;
  today: string;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(value && value >= today ? value : today);
  const [pending, start] = useRun();
  const save = (d: string) =>
    start(async () => {
      if (workToast(await rescheduleFollowUp([requestId], d), `${name}: hẹn ${fmtDate(d)}`)) setOpen(false);
    });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Dời hẹn: ${name}`} title="Dời hẹn" className={cn("rounded text-left underline-offset-2 hover:underline", className)}>{children}</button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72" onClick={(e) => e.stopPropagation()}>
        <div className="text-sm font-medium">Dời hẹn</div>
        <div className="flex flex-wrap gap-1.5">
          <Chip on={false} onClick={() => save(today)}>Hôm nay</Chip>
          {NEXT_PRESETS.map((p) => <Chip key={p.days} on={value === addDays(today, p.days)} onClick={() => save(addDays(today, p.days))}>{p.label}</Chip>)}
        </div>
        <div className="flex items-center gap-2">
          <Input type="date" aria-label="Ngày hẹn" value={date} min={today} onChange={(e) => setDate(e.target.value)} className="h-8" />
          <Button size="sm" disabled={pending || !date || date < today} onClick={() => save(date)}>Lưu</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Sao ưu tiên: bấm để bật / tắt */
export function PriorityStar({ requestId, name, on, className }: { requestId: string; name: string; on: boolean; className?: string }) {
  const [shown, setShown] = useState(on);
  const [seen, setSeen] = useState(on);
  const [pending, start] = useRun();
  if (seen !== on) { setSeen(on); setShown(on); }
  return (
    <button
      type="button"
      aria-pressed={shown}
      aria-label={`Ưu tiên: ${name}`}
      title={shown ? "Bỏ ưu tiên" : "Ưu tiên"}
      disabled={pending}
      onClick={() => {
        setShown(!shown);
        start(async () => { const r = await setRequestPriority(requestId, !shown); if (r.error) { setShown(shown); toast.error(r.error); } });
      }}
      className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground/50 hover:text-amber-500", shown && "text-amber-500", className)}
    >
      <Star className={cn("size-4", shown && "fill-current")} />
    </button>
  );
}
