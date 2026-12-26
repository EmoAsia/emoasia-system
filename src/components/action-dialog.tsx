"use client";

import { InfoTip } from "@/components/info-tip";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { useFocusError } from "@/components/use-focus-error";
import { guard } from "@/components/use-run";
import { OPENED } from "@/lib/form-merge";
import { cn } from "@/lib/utils";

export type ActionState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; /** Lưu được nhưng có điều cần biết → toast cảnh báo */ notice?: string; /** Nút Mở trong toast đó */ noticeHref?: string };

/** Toast cảnh báo của `ActionState.notice` (lâu hơn toast thường: có việc phải làm tiếp) */
export function toastNotice(st: Pick<ActionState, "notice" | "noticeHref">) {
  if (st.notice) toast.warning(st.notice, { duration: 10_000, action: st.noticeHref ? { label: "Mở", onClick: () => window.open(st.noticeHref, "_blank") } : undefined });
}

/**
 * Gửi form qua onSubmit thay vì `action=`: React 19 tự xoá trắng form sau mỗi lần gửi kiểu `action=`,
 * nên khi server báo lỗi người dùng mất hết dữ liệu đã nhập. Lưu thành công thì form vẫn được làm mới (đóng dialog / đổi key).
 */
export const keepValues = (formAction: (f: FormData) => void, prepare?: (f: FormData) => void) => (e: React.FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const data = new FormData(e.currentTarget);
  prepare?.(data);
  startTransition(() => formAction(data));
};

/**
 * Dialog chứa form gửi server action. Đóng + toast khi action trả { ok: true }.
 * `children` nhận fieldErrors để hiển thị lỗi từng trường.
 */
export function ActionDialog({
  trigger,
  title,
  description,
  info,
  action,
  submitLabel = "Lưu",
  againLabel,
  successMessage = "Đã lưu",
  className,
  formClassName,
  children,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  once,
}: {
  /** Form ghi tiền: gửi kèm `opId`, giữ nguyên khi bấm Lưu lại / Tiếp tục bản nhập dở → server nhận ra lần đã ghi (sentBefore) */
  once?: boolean;
  /** Điều khiển từ ngoài (vd. mở từ menu ··· của dòng) */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Mở sẵn khi vào trang (vd. ?chot=1 sau khi ghi follow-up "Khách đồng ý") */
  defaultOpen?: boolean;
  trigger?: React.ReactNode;
  title: string;
  description?: string;
  /** Giải thích form — hiện trong ⓘ cạnh tiêu đề (description giữ cho câu báo hậu quả cần thấy ngay) */
  info?: React.ReactNode;
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel?: string;
  /** Thêm nút phụ: lưu xong giữ hộp thoại mở với form mới (nhập nhiều dòng liền nhau) */
  againLabel?: string;
  successMessage?: string;
  className?: string;
  formClassName?: string;
  children: (errors: Record<string, string>) => React.ReactNode;
}) {
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp ?? openState;
  const setOpen = (o: boolean) => { setOpenState(o); onOpenChange?.(o); };
  const [key, setKey] = useState(0);
  // Câu báo lúc bấm Lưu: lưu xong trang đổi trạng thái (Chốt → Đã trả) thì prop đã là của thao tác kế tiếp
  const sentMessage = useRef(successMessage);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setKey((k) => k + 1);
      }}
    >
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className={cn("max-h-[90svh] overflow-y-auto", className)}>
        <DialogHeader>
          <DialogTitle className="flex items-center">{title}{info && <InfoTip>{info}</InfoTip>}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : info ? <DialogDescription className="sr-only">{info}</DialogDescription> : null}
        </DialogHeader>
        <InnerForm
          key={key}
          draftKey={`draft:${title}`}
          action={(st, form) => { sentMessage.current = successMessage; return action(st, form); }}
          submitLabel={submitLabel}
          againLabel={againLabel}
          once={once}
          onDone={(st, again) => {
            if (again) setKey((k) => k + 1);
            else setOpen(false);
            toast.success(sentMessage.current);
            toastNotice(st);
          }}
          className={formClassName}
        >
          {children}
        </InnerForm>
      </DialogContent>
    </Dialog>
  );
}

/** Server thấy điều bất thường (trùng, số lạ) → hiện câu cảnh báo kèm ô xác nhận; tick rồi lưu lại là ghi. Tick gắn với đúng câu đó: sửa số ra cảnh báo khác thì phải tick lại */
export function ConfirmCheck({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <label className="col-span-full flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <input key={text} type="checkbox" name="confirm" value={text} className="mt-1" />
      <span>{text} <b className="font-medium">Đã kiểm tra, vẫn ghi.</b></span>
    </label>
  );
}

/** Ô không lưu nháp: ẩn, file, mật khẩu, giấy tờ / tài khoản */
const SKIP_TYPES = new Set(["hidden", "file", "password", "submit", "button"]);
const SENSITIVE = /pass|cccd|idcard|idnumber|account|bank|token|secret/i;
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const draftable = (el: Element): el is Field =>
  (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) &&
  !!el.name && !SKIP_TYPES.has((el as HTMLInputElement).type) && !SENSITIVE.test(el.name) && el.getAttribute("aria-hidden") !== "true";

function snapshot(form: HTMLFormElement): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const el of Array.from(form.elements)) {
    if (!draftable(el)) continue;
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      if (el.type === "radio") { if (el.checked) out[`${el.name}`] = el.value; } else out[`${el.name}::${el.value}`] = el.checked;
    } else out[el.name] = el.value;
  }
  return out;
}

/** Điền lại theo cách React nhận được (setter gốc + sự kiện input / change) — dùng được cho cả ô có state */
function restore(form: HTMLFormElement, data: Record<string, string | boolean>) {
  for (const el of Array.from(form.elements)) {
    if (!draftable(el)) continue;
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      const want = el.type === "radio" ? data[el.name] === el.value : data[`${el.name}::${el.value}`];
      if (typeof want === "boolean" && want !== el.checked) el.click();
      continue;
    }
    const v = data[el.name];
    if (typeof v !== "string" || v === el.value) continue;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  }
}

/**
 * Tự lưu nháp (giao diện mới, docs/UX-PLAN.md 2.9): gõ tới đâu lưu tới đó vào sessionStorage của tab (đóng tab là mất);
 * mở lại hộp thoại thấy "Tiếp tục nhập dở". Lưu thành công thì xoá nháp.
 */
function useDraft(formRef: React.RefObject<HTMLFormElement | null>, key: string | undefined, opId: string | undefined, setOpId: (id: string) => void) {
  const path = usePathname();
  const base = key ? `${key}@${path}` : null;
  const [saved, setSaved] = useState<{ at: number; data: Record<string, string | boolean>; opId?: string } | null>(null);
  const initial = useRef<string>("");
  const full = useRef<string | null>(null);
  useEffect(() => {
    if (!base || !formRef.current) return;
    initial.current = JSON.stringify(snapshot(formRef.current));
    // Cùng tiêu đề nhưng khác đối tượng (vd. "Sửa dịch vụ" ở từng dòng) → khác giá trị ban đầu → khác nháp
    full.current = `${base}#${hash(initial.current)}`;
    try {
      const raw = sessionStorage.getItem(full.current);
      if (raw) setSaved(JSON.parse(raw));
    } catch { /* bỏ qua */ }
  }, [base, formRef]);
  const onInput = () => {
    const k = full.current;
    if (!k || !formRef.current) return;
    const data = snapshot(formRef.current);
    try {
      if (JSON.stringify(data) === initial.current) sessionStorage.removeItem(k);
      else sessionStorage.setItem(k, JSON.stringify({ at: Date.now(), data, opId }));
    } catch { /* bỏ qua */ }
  };
  const clear = () => { const k = full.current; if (k) try { sessionStorage.removeItem(k); } catch { /* bỏ qua */ } setSaved(null); };
  const resume = () => { if (saved && formRef.current) restore(formRef.current, saved.data); if (saved?.opId) setOpId(saved.opId); setSaved(null); };
  return { saved, onInput: base ? onInput : undefined, clear, resume };
}

function hash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function InnerForm({
  action,
  submitLabel,
  againLabel,
  onDone,
  className,
  children,
  draftKey,
  once,
}: {
  draftKey?: string;
  once?: boolean;
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel: string;
  againLabel?: string;
  onDone: (state: ActionState, again: boolean) => void;
  className?: string;
  children: (errors: Record<string, string>) => React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(guard(action), {});
  const [opId, setOpId] = useState(() => (once ? crypto.randomUUID() : undefined));
  const again = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const draft = useDraft(formRef, draftKey, opId, setOpId);
  // Giá trị lúc mở: server biết ô nào mình thật sự sửa, không đè ô người khác vừa đổi (`keepNewer`)
  const opened = useRef("");
  useEffect(() => { if (formRef.current) opened.current = JSON.stringify(Object.fromEntries([...new FormData(formRef.current)].filter(([, v]) => typeof v === "string"))); }, []);
  useFocusError(formRef, state.fieldErrors);
  useEffect(() => {
    if (state.ok) { draft.clear(); onDone(state, again.current); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <form ref={formRef} onSubmit={keepValues(formAction, (f) => f.set(OPENED, opened.current))} onInput={draft.onInput} onChange={draft.onInput} className={cn("grid gap-4", className)}>
      {draft.saved && (
        <div role="status" className="col-span-full flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          <span>Có bản nhập dở lúc {new Date(draft.saved.at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</span>
          <Button type="button" size="sm" variant="outline" className="ml-auto h-7 bg-card" onClick={draft.resume}>Tiếp tục</Button>
          <Button type="button" size="sm" variant="ghost" className="h-7" onClick={draft.clear}>Bỏ</Button>
        </div>
      )}
      {opId && <input type="hidden" name="opId" value={opId} />}
      {children(state.fieldErrors ?? {})}
      {state.error && (
        <Alert variant="destructive" className="col-span-full">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      <DialogFooter className="col-span-full">
        {againLabel && <Button type="button" variant="outline" disabled={pending} onClick={() => { again.current = true; formRef.current?.requestSubmit(); }}>{againLabel}</Button>}
        <Button type="submit" disabled={pending} onClick={() => { again.current = false; }}>
          {pending ? "Đang lưu…" : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Form nhỏ inline (không dialog) — reset sau khi lưu thành công */
export function InlineActionForm({
  action,
  submitLabel = "Lưu",
  successMessage = "Đã lưu",
  className,
  children,
}: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel?: string;
  successMessage?: string;
  className?: string;
  children: (errors: Record<string, string>) => React.ReactNode;
}) {
  const [key, setKey] = useState(0);
  return (
    <InlineInner
      key={key}
      action={action}
      submitLabel={submitLabel}
      className={className}
      onDone={(st) => {
        toast.success(successMessage);
        toastNotice(st);
        setKey((k) => k + 1);
      }}
    >
      {children}
    </InlineInner>
  );
}

function InlineInner({
  action,
  submitLabel,
  className,
  onDone,
  children,
}: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel: string;
  className?: string;
  onDone: (state: ActionState) => void;
  children: (errors: Record<string, string>) => React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(guard(action), {});
  useEffect(() => {
    if (state.ok) onDone(state);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <form onSubmit={keepValues(formAction)} className={cn("grid gap-3", className)}>
      {children(state.fieldErrors ?? {})}
      {state.error && (
        <Alert variant="destructive" className="col-span-full">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      <div className="col-span-full flex justify-end">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Đang lưu…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
