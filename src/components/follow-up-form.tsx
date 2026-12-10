"use client";

import { startTransition, useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, PhoneCall, Trash2 } from "lucide-react";
import { addFollowUp, deleteFollowUp, updateFollowUp } from "@/app/actions/requests";
import { ActionDialog } from "@/components/action-dialog";
import { NativeSelect } from "@/components/form-field";
import { Field } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { addDays, fmtDate } from "@/lib/domain/dates";
import {
  FEEDBACK_TEMPLATES, FOLLOW_UP_CHANNEL_LABEL, NEXT_PRESETS, NO_REPLY_TEMPLATE, SILENT_CLOSE_AFTER, suggestNextDays,
} from "@/lib/domain/follow-up";
import { FOLLOW_UP_CHANNELS, type FollowUpChannel } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

type Outcome = "CONTINUE" | "WON" | "LOST";
const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: "CONTINUE", label: "Còn theo" },
  { value: "WON", label: "Khách đồng ý" },
  { value: "LOST", label: "Không chốt" },
];

export function Chip({ on, onClick, children, tone }: { on?: boolean; onClick: () => void; children: React.ReactNode; tone?: "good" | "bad" }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs transition-colors",
        on
          ? tone === "good"
            ? "border-emerald-600 bg-emerald-600 text-white"
            : tone === "bad"
              ? "border-rose-600 bg-rose-600 text-white"
              : "border-primary bg-primary text-primary-foreground"
          : "bg-background hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

export interface FollowUpFormProps {
  requestId: string;
  today: string;
  /** Số lần gần nhất liên tiếp khách không trả lời */
  streak?: number;
  /** Link request (hồ sơ lead) — "Khách đồng ý" mở dialog Chốt booking ở đó */
  leadHref: string;
  onDone?: () => void;
}

/** Ghi follow-up: kết quả · kênh · feedback (mẫu nhanh) · hẹn lần sau (chọn nhanh) */
export function FollowUpForm({ requestId, today, streak = 0, leadHref, onDone }: FollowUpFormProps) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(addFollowUp.bind(null, requestId), {});
  const [outcome, setOutcome] = useState<Outcome>("CONTINUE");
  const [channel, setChannel] = useState<FollowUpChannel | "">("");
  const [feedback, setFeedback] = useState("");
  const [noReply, setNoReply] = useState(false);
  const suggested = suggestNextDays(streak + (noReply ? 1 : 0));
  const [nextDays, setNextDays] = useState<number | "custom">(suggested);
  const [nextCustom, setNextCustom] = useState(addDays(today, suggested));
  const [otherDay, setOtherDay] = useState(false);
  const [date, setDate] = useState(today);
  const silent = streak + (noReply ? 1 : 0) >= SILENT_CLOSE_AFTER;

  useEffect(() => {
    if (!state.ok) return;
    toast.success(outcome === "LOST" ? "Đã ghi và đóng request" : "Đã ghi follow-up");
    onDone?.();
    if (outcome === "WON") router.push(`${leadHref}?chot=1`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const pickTemplate = (t: string) => {
    setFeedback((f) => (f.trim() && !FEEDBACK_TEMPLATES.some((x) => x === f.trim()) ? `${f.trim()} · ${t}` : t));
    if (t === NO_REPLY_TEMPLATE) {
      setNoReply(true);
      if (nextDays !== "custom") setNextDays(suggestNextDays(streak + 1));
    }
  };
  const next = outcome !== "CONTINUE" ? "" : nextDays === "custom" ? nextCustom : addDays(date, nextDays);
  const e = state.fieldErrors ?? {};

  return (
    <form
      onSubmit={(ev) => {
        ev.preventDefault();
        const data = new FormData(ev.currentTarget);
        startTransition(() => formAction(data));
      }}
      className="grid gap-4"
    >
      <input type="hidden" name="outcome" value={outcome} />
      <input type="hidden" name="channel" value={channel} />
      <input type="hidden" name="noReply" value={noReply ? "1" : ""} />
      <input type="hidden" name="nextFollowUpAt" value={next} />
      <input type="hidden" name="date" value={date} />

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Kết quả">
        <span className="mr-1 text-xs text-muted-foreground">Kết quả</span>
        {OUTCOMES.map((o) => (
          <Chip key={o.value} on={outcome === o.value} onClick={() => setOutcome(o.value)} tone={o.value === "WON" ? "good" : o.value === "LOST" ? "bad" : undefined}>
            {o.label}
          </Chip>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Kênh liên hệ">
        <span className="mr-1 text-xs text-muted-foreground">Kênh</span>
        {FOLLOW_UP_CHANNELS.map((c) => (
          <Chip key={c} on={channel === c} onClick={() => setChannel(channel === c ? "" : c)}>{FOLLOW_UP_CHANNEL_LABEL[c]}</Chip>
        ))}
      </div>

      <Field label={outcome === "LOST" ? "Lý do không chốt *" : "Feedback của khách *"} htmlFor={`fb-${requestId}`} error={e.feedback}>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {FEEDBACK_TEMPLATES.map((t) => (
              <Chip key={t} on={feedback.includes(t)} onClick={() => pickTemplate(t)}>{t}</Chip>
            ))}
          </div>
          <Textarea id={`fb-${requestId}`} name="feedback" rows={2} value={feedback} onChange={(ev) => setFeedback(ev.target.value)} />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={noReply} onChange={(ev) => setNoReply(ev.target.checked)} className="size-3.5" />
            Khách không trả lời
          </label>
        </div>
      </Field>

      {silent && outcome === "CONTINUE" && (
        <Alert className="border-amber-300 text-amber-800 dark:text-amber-300">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            Khách không trả lời {streak + (noReply ? 1 : 0)} lần liên tiếp.
            <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => setOutcome("LOST")}>Đóng request</Button>
          </AlertDescription>
        </Alert>
      )}

      {outcome === "CONTINUE" && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Hẹn lần tiếp theo">
            <span className="mr-1 text-xs text-muted-foreground">Hẹn lần sau</span>
            {NEXT_PRESETS.map((p) => (
              <Chip key={p.days} on={nextDays === p.days} onClick={() => setNextDays(p.days)}>{p.label}</Chip>
            ))}
            <Chip on={nextDays === "custom"} onClick={() => setNextDays("custom")}>Chọn ngày</Chip>
            {nextDays !== "custom" && <span className="text-xs text-muted-foreground">→ {fmtDate(next)}</span>}
          </div>
          {nextDays === "custom" && (
            <Input type="date" aria-label="Ngày hẹn lần sau" value={nextCustom} min={today} onChange={(ev) => setNextCustom(ev.target.value)} className="w-44" />
          )}
          {e.nextFollowUpAt && <p className="text-xs text-destructive">{e.nextFollowUpAt}</p>}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {otherDay ? (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Ngày liên hệ
            <Input type="date" value={date} max={today} onChange={(ev) => setDate(ev.target.value)} className="h-8 w-40" />
          </label>
        ) : (
          <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setOtherDay(true)}>
            Ghi cho ngày khác
          </button>
        )}
        <Button type="submit" disabled={pending} variant={outcome === "LOST" ? "destructive" : "default"}>
          {pending ? "Đang lưu…" : outcome === "WON" ? "Ghi & chốt booking" : outcome === "LOST" ? "Ghi & đóng request" : "Ghi follow-up"}
        </Button>
      </div>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}

/** Nút mở form ghi follow-up trong dialog (Hôm nay, danh sách Requests) */
export function FollowUpDialog({ title, label = "Ghi", ...props }: FollowUpFormProps & { title: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setKey((k) => k + 1);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={(ev) => ev.stopPropagation()} aria-label={`Ghi follow-up: ${title}`}>
          <PhoneCall className="size-3.5" /> {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg" onClick={(ev) => ev.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>Ghi follow-up</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        <FollowUpForm key={key} {...props} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Sửa / xoá lần follow-up của mình (server kiểm lại: người ghi, trong 24 giờ) */
export function FollowUpEntryActions({ f }: { f: { id: string; date: string; feedback: string; channel?: FollowUpChannel; noReply?: boolean } }) {
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex items-center gap-0.5">
      <ActionDialog
        trigger={<Button size="icon" variant="ghost" className="size-6" aria-label="Sửa lần follow-up"><Pencil className="size-3" /></Button>}
        title="Sửa lần follow-up"
        info="Người ghi sửa / xoá được trong 24 giờ; bản cũ lưu ở nhật ký."
        action={updateFollowUp.bind(null, f.id)}
      >
        {(e) => (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Ngày" htmlFor={`d-${f.id}`} error={e.date}>
                <Input id={`d-${f.id}`} name="date" type="date" defaultValue={f.date} />
              </Field>
              <Field label="Kênh" htmlFor={`c-${f.id}`}>
                <NativeSelect id={`c-${f.id}`} name="channel" defaultValue={f.channel ?? ""}>
                  <option value="">—</option>
                  {FOLLOW_UP_CHANNELS.map((c) => <option key={c} value={c}>{FOLLOW_UP_CHANNEL_LABEL[c]}</option>)}
                </NativeSelect>
              </Field>
            </div>
            <Field label="Feedback" htmlFor={`f-${f.id}`} error={e.feedback}>
              <Textarea id={`f-${f.id}`} name="feedback" rows={3} defaultValue={f.feedback} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="noReply" value="1" defaultChecked={f.noReply} className="size-3.5" /> Khách không trả lời
            </label>
          </>
        )}
      </ActionDialog>
      <Button
        size="icon"
        variant="ghost"
        className="size-6 text-muted-foreground hover:text-destructive"
        aria-label="Xoá lần follow-up"
        disabled={pending}
        onClick={() => {
          if (!confirm("Xoá lần follow-up này?")) return;
          start(async () => {
            const r = await deleteFollowUp(f.id);
            if (r.error) toast.error(r.error);
            else toast.success("Đã xoá");
          });
        }}
      >
        <Trash2 className="size-3" />
      </Button>
    </span>
  );
}
