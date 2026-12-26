"use client";

import { useState } from "react";
import { CalendarClock, Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { closeRequests, markFollowedUp, rescheduleFollowUp, type WorkResult } from "@/app/actions/request-work";
import { workToast } from "@/components/follow-up-quick";
import { LostReasonFields, useLostReason } from "@/components/lost-reason";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useRun } from "@/components/use-run";
import { addDays, fmtDate } from "@/lib/domain/dates";
import { NEXT_PRESETS } from "@/lib/domain/follow-up";

const BAR_BTN = "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium disabled:opacity-50";

/**
 * Thanh "Đã chọn N" ở Requests: một ô Hẹn dùng chung cho Đã follow-up và Dời hẹn. Mặc định "Theo ngày đến" (mỗi khách một ngày gợi ý),
 * nên ghi follow-up cho cả loạt chỉ cần một lần bấm; làm nhầm thì Hoàn tác cả lô.
 */
export function RequestBulkBar({ ids, today, clear, children }: { ids: string[]; today: string; clear: () => void; /** Chia sales (người có quyền chia) */ children?: React.ReactNode }) {
  const router = useRouter();
  const [when, setWhen] = useState("auto");
  const [date, setDate] = useState(addDays(today, 3));
  const [closing, setClosing] = useState(false);
  const [pending, start] = useRun();
  const lost = useLostReason();
  const next = when === "auto" ? undefined : when === "custom" ? date : addDays(today, Number(when));
  const run = (act: () => Promise<WorkResult>, done: (n: number) => string) =>
    start(async () => {
      const r = await act();
      if (!workToast(r, done(r.n ?? 0))) return;
      setClosing(false);
      clear();
      router.refresh();
    });
  return (
    <>
      <span className="flex flex-wrap items-center gap-1.5">
        <label className="flex items-center gap-1.5">
          <span className="text-inverse-muted">Hẹn</span>
          <select aria-label="Hẹn lần sau" value={when} onChange={(e) => setWhen(e.target.value)} className="h-8 rounded-md border border-white/20 bg-white/10 px-2 text-sm text-inherit [&>option]:text-foreground">
            <option value="auto">Theo ngày đến</option>
            {NEXT_PRESETS.map((p) => <option key={p.days} value={p.days}>{p.label}</option>)}
            <option value="custom">Chọn ngày</option>
          </select>
        </label>
        {when === "custom" && <Input type="date" aria-label="Ngày hẹn" value={date} min={today} onChange={(e) => setDate(e.target.value)} className="h-8 w-36 text-foreground" />}
        <button type="button" disabled={pending} className={`${BAR_BTN} bg-white text-inverse`} onClick={() => run(() => markFollowedUp(ids, { next }), (n) => `Đã ghi follow-up ${n} request${next ? ` · hẹn ${fmtDate(next)}` : ""}`)}>
          <Check className="size-4" /> Đã follow-up
        </button>
        <button type="button" disabled={pending} title="Chỉ đổi ngày hẹn, không ghi thành một lần follow-up" className={`${BAR_BTN} border border-white/20 hover:bg-white/10`} onClick={() => run(() => rescheduleFollowUp(ids, next), (n) => `Đã dời hẹn ${n} request${next ? ` sang ${fmtDate(next)}` : ""}`)}>
          <CalendarClock className="size-4" /> Dời hẹn
        </button>
        <button type="button" disabled={pending} className={`${BAR_BTN} border border-white/20 hover:bg-white/10`} onClick={() => setClosing(true)}>
          <X className="size-4" /> Không chốt
        </button>
      </span>
      {children}
      <Dialog open={closing} onOpenChange={setClosing}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Không chốt {ids.length} request</DialogTitle></DialogHeader>
          <div className="grid gap-4"><LostReasonFields {...lost} id="bulk-lost" /></div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setClosing(false)}>Huỷ</Button>
            <Button variant="destructive" disabled={pending || !lost.ready} onClick={() => run(() => closeRequests(ids, { lostCode: lost.code as Exclude<typeof lost.code, "">, lostReason: lost.note }), (n) => `Đã đóng ${n} request`)}>Không chốt</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
