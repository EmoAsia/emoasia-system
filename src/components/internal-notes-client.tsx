"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { SendHorizonal } from "lucide-react";
import { addInternalNote, type NoteState } from "@/app/actions/notes";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export function NoteComposer({ target }: { target: { requestId?: string; bookingId?: string } }) {
  const [state, action, pending] = useActionState<NoteState, FormData>(addInternalNote.bind(null, target), {});
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (state.ok) {
      formRef.current?.reset();
      inputRef.current?.focus();
    }
  }, [state]);
  return (
    <form ref={formRef} action={action} className="space-y-1.5">
      <div className="flex items-end gap-2">
        <Textarea
          ref={inputRef}
          name="body"
          rows={2}
          maxLength={5000}
          placeholder="Nhắn cho đồng nghiệp… (Enter để gửi, Shift+Enter xuống dòng)"
          className="min-h-11 resize-none"
          aria-label="Internal note"
          onKeyDown={(e) => {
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

/** Tự tải lại ghi chú mới mỗi 30 giây khi tab đang mở */
export function NotesAutoRefresh({ intervalMs = 30_000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, intervalMs);
    return () => clearInterval(id);
  }, [router, intervalMs]);
  return null;
}
