"use client";

import { keepValues } from "@/components/action-dialog";
import { useActionState, useEffect, useRef, useState } from "react";
import { SendHorizonal } from "lucide-react";
import { addInternalNote, type NoteState } from "@/app/actions/notes";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { guard } from "@/components/use-run";
import { mentionQuery } from "@/lib/domain/mention";
import { fold } from "@/lib/search-text";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export function NoteComposer({
  target,
  mentionables = [],
}: {
  target: { requestId?: string; bookingId?: string };
  /** Người có thể @nhắc tên (xem được chuyến đi này) */
  mentionables?: { id: string; name: string; role?: string }[];
}) {
  const [state, action, pending] = useActionState<NoteState, FormData>(guard(addInternalNote.bind(null, target)), {});
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [mq, setMq] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  // Chữ chưa gửi giữ trong tab này: tải lại trang, sang mục khác rồi quay lại vẫn còn
  const draftKey = `note:${target.bookingId ?? target.requestId}`;
  const keepDraft = (text: string) => { try { if (text.trim()) sessionStorage.setItem(draftKey, text); else sessionStorage.removeItem(draftKey); } catch { /* bộ nhớ trình duyệt bị chặn */ } };
  useEffect(() => {
    try { if (inputRef.current && !inputRef.current.value) inputRef.current.value = sessionStorage.getItem(draftKey) ?? ""; } catch { /* bỏ qua */ }
  }, [draftKey]);
  useEffect(() => {
    if (state.ok) {
      keepDraft("");
      formRef.current?.reset();
      setMq(null);
      inputRef.current?.focus();
      if (state.mentioned) toast.success(`Đã gửi và báo cho ${state.mentioned} người được nhắc`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ chạy khi có kết quả gửi
  }, [state]);

  const options = mq ? mentionables.filter((m) => fold(m.name).split(/\s+/).some((w) => w.startsWith(fold(mq.query))) || fold(m.name).startsWith(fold(mq.query))).slice(0, 6) : [];
  const open = !!mq && options.length > 0;

  const refresh = (el: HTMLTextAreaElement) => {
    setMq(mentionQuery(el.value, el.selectionStart ?? el.value.length));
    setActive(0);
  };
  const pick = (m: { name: string }) => {
    const el = inputRef.current;
    if (!el || !mq) return;
    const caret = el.selectionStart ?? el.value.length;
    const text = `${el.value.slice(0, mq.start)}@${m.name} ${el.value.slice(caret)}`;
    el.value = text;
    keepDraft(text);
    const pos = mq.start + m.name.length + 2;
    el.setSelectionRange(pos, pos);
    el.focus();
    setMq(null);
  };

  return (
    <form ref={formRef} onSubmit={keepValues(action)} className="relative space-y-1.5">
      {open && (
        <ul role="listbox" aria-label="Nhắc tên" className="absolute top-full left-0 z-20 mt-1 w-64 overflow-hidden rounded-md border bg-popover p-1 text-sm shadow-md">
          {options.map((m, i) => (
            <li
              key={m.id}
              role="option"
              aria-selected={i === active}
              className={cn("flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5", i === active && "bg-accent")}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(m);
              }}
            >
              <span className="truncate">{m.name}</span>
              {m.role && <span className="shrink-0 text-xs text-muted-foreground">{m.role}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-2">
        <Textarea
          ref={inputRef}
          name="body"
          rows={2}
          maxLength={5000}
          placeholder={mentionables.length ? "Ghi chú nội bộ, gõ @ để nhắc tên" : "Ghi chú nội bộ"}
          title="Enter để gửi, Shift+Enter xuống dòng"
          className="min-h-11 resize-none border-amber-300 bg-amber-50"
          aria-label="Internal note"
          onInput={(e) => { keepDraft(e.currentTarget.value); refresh(e.currentTarget); }}
          onClick={(e) => refresh(e.currentTarget)}
          onBlur={() => setTimeout(() => setMq(null), 100)}
          onKeyDown={(e) => {
            if (open) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => (a + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
                return;
              }
              if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
                e.preventDefault();
                pick(options[active] ?? options[0]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMq(null);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (e.currentTarget.value.trim()) formRef.current?.requestSubmit();
            }
          }}
        />
        <Button type="submit" size="icon" disabled={pending} aria-label="Gửi">
          <SendHorizonal />
        </Button>
      </div>
      {state.error && <p className="text-xs text-destructive">{state.error}</p>}
    </form>
  );
}
