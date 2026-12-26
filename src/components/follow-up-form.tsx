"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, PhoneCall, Trash2 } from "lucide-react";
import { addFollowUp, deleteFollowUp, updateFollowUp } from "@/app/actions/requests";
import { ActionDialog, keepValues } from "@/components/action-dialog";
import { Chip } from "@/components/chip";
import { ContactButtons } from "@/components/contact";
import { Field, NativeSelect } from "@/components/form-field";
import { LostReasonFields, useLostReason } from "@/components/lost-reason";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { guard, useRun } from "@/components/use-run";
import { addDays, fmtDate } from "@/lib/domain/dates";
import {
  FEEDBACK_TEMPLATES, FOLLOW_UP_CHANNEL_LABEL, NEXT_PRESETS, approxTravel, closeHint, isNoReplyTemplate, suggestNextDays,
} from "@/lib/domain/follow-up";
import { FOLLOW_UP_CHANNELS, type FollowUpChannel } from "@/lib/domain/types";

type Outcome = "CONTINUE" | "WON" | "LOST";
const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: "CONTINUE", label: "Còn theo" },
  { value: "WON", label: "Khách đồng ý" },
  { value: "LOST", label: "Không chốt" },
];

export interface FollowUpFormProps {
  requestId: string;
  today: string;
  /** Số lần gần nhất liên tiếp khách chưa phản hồi */
  streak?: number;
  /** Đã báo giá cho khách → hẹn theo ngày đến; chưa thì hẹn sát */
  quoted: boolean;
  /** Ngày đến (và khoảng thời gian khách ghi) → gợi ý hẹn, nhắc khi đã qua ngày đến */
  travelStart?: string;
  travelDateText?: string;
  /** Liên hệ khách ngay trên form (người dùng được nhắn khách) */
  contact?: { phone?: string; email?: string; name: string };
  /** Link request (hồ sơ lead) — "Khách đồng ý" mở dialog Tạo booking ở đó */
  leadHref: string;
  /** Request đã có booking giữ chỗ (hoặc đã nhả): "Khách đồng ý" mở booking để Chốt / Khôi phục, không tạo booking nữa */
  booking?: { href: string; holding: boolean };
  onDone?: () => void;
}

/** Ghi follow-up: kết quả · kênh · phản hồi (mẫu nhanh, không bắt buộc) · hẹn lần sau (gợi ý theo ngày đến) */
export function FollowUpForm({ requestId, today, quoted, streak = 0, travelStart, travelDateText, contact, leadHref, booking, onDone }: FollowUpFormProps) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(guard(addFollowUp.bind(null, requestId)), {});
  const [outcome, setOutcome] = useState<Outcome>("CONTINUE");
  const [channel, setChannel] = useState<FollowUpChannel | "">("");
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState("");
  const lost = useLostReason();
  const feedback = [...picked, text.trim()].filter(Boolean).join(" · ");
  const noReply = picked.some(isNoReplyTemplate);
  // Lần này tính luôn: chưa ghi phản hồi = khách còn im lặng
  const quiet = streak + (noReply || !feedback ? 1 : 0);
  const travel = approxTravel({ travelStart, travelDateText }, today);
  const [chosen, setChosen] = useState<number | "custom" | null>(null);
  const nextDays = chosen ?? suggestNextDays({ quoted, streak: quiet, travel, today });
  const [nextCustom, setNextCustom] = useState(addDays(today, 1));
  const [otherDay, setOtherDay] = useState(false);
  const [date, setDate] = useState(today);
  const hint = closeHint({ streak, travelStart, travel, today });

  useEffect(() => {
    if (!state.ok) return;
    toast.success(outcome === "LOST" ? "Đã đóng request" : "Đã ghi follow-up");
    onDone?.();
    if (outcome === "WON") router.push(booking?.href ?? `${leadHref}?chot=1`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const toggle = (t: string) => setPicked((xs) => (xs.includes(t) ? xs.filter((x) => x !== t) : [...xs.filter((x) => !(isNoReplyTemplate(t) && isNoReplyTemplate(x))), t]));
  const next = outcome !== "CONTINUE" ? "" : nextDays === "custom" ? nextCustom : addDays(today, nextDays);
  const e = state.fieldErrors ?? {};

  return (
    <form onSubmit={keepValues(formAction)} className="grid gap-4">
      <input type="hidden" name="outcome" value={outcome} />
      <input type="hidden" name="channel" value={channel} />
      <input type="hidden" name="nextFollowUpAt" value={next} />
      <input type="hidden" name="date" value={date} />

      {contact && (contact.phone || contact.email) && <ContactButtons {...contact} onUse={setChannel} />}

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Kết quả">
        <span className="mr-1 text-xs text-muted-foreground">Kết quả</span>
        {OUTCOMES.filter((o) => !booking?.holding || o.value !== "LOST").map((o) => (
          <Chip key={o.value} on={outcome === o.value} onClick={() => setOutcome(o.value)} tone={o.value === "WON" ? "good" : o.value === "LOST" ? "bad" : undefined}>
            {o.label}
          </Chip>
        ))}
      </div>

      {hint && outcome === "CONTINUE" && (
        <Alert className="border-amber-300 text-amber-800 dark:text-amber-300">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {hint}
            {!booking?.holding && <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => { setOutcome("LOST"); lost.onCode("NO_REPLY"); }}>Không chốt</Button>}
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Kênh liên hệ">
        <span className="mr-1 text-xs text-muted-foreground">Kênh</span>
        {FOLLOW_UP_CHANNELS.map((c) => (
          <Chip key={c} on={channel === c} onClick={() => setChannel(channel === c ? "" : c)}>{FOLLOW_UP_CHANNEL_LABEL[c]}</Chip>
        ))}
      </div>

      {outcome === "LOST" ? (
        <LostReasonFields {...lost} id={`fb-${requestId}`} noteName="feedback" errors={e} />
      ) : (
        <Field label="Phản hồi của khách" htmlFor={`fb-${requestId}`} error={e.feedback} info="Không bắt buộc. Để trống = đã liên hệ, khách chưa phản hồi.">
          <div className="space-y-2">
            <input type="hidden" name="feedback" value={feedback} />
            <input type="hidden" name="noReply" value={noReply ? "1" : ""} />
            <div className="flex flex-wrap gap-1.5">
              {FEEDBACK_TEMPLATES.map((t) => <Chip key={t} on={picked.includes(t)} onClick={() => toggle(t)}>{t}</Chip>)}
            </div>
            <Textarea id={`fb-${requestId}`} rows={2} value={text} onChange={(ev) => setText(ev.target.value)} />
          </div>
        </Field>
      )}

      {outcome === "CONTINUE" && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Hẹn lần tiếp theo">
            <span className="mr-1 text-xs text-muted-foreground">Hẹn lần sau</span>
            {NEXT_PRESETS.map((p) => (
              <Chip key={p.days} on={nextDays === p.days} onClick={() => setChosen(p.days)}>{p.label}</Chip>
            ))}
            <Chip on={nextDays === "custom"} onClick={() => setChosen("custom")}>Chọn ngày</Chip>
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
          {pending ? "Đang lưu…" : outcome === "WON" ? (booking ? "Ghi & mở booking" : "Ghi & tạo booking") : outcome === "LOST" ? "Đóng request" : "Ghi follow-up"}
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
  const [pending, start] = useRun();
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
            <Field label="Phản hồi của khách" htmlFor={`f-${f.id}`} error={e.feedback}>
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
        onClick={async () => {
          if (!(await confirmDialog("Xoá lần follow-up này? Trạng thái và ngày hẹn về như trước lần đó.", "Xoá"))) return;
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
