"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { NUM_ERROR, readNum, selectAllProps, showNum, type NumKind } from "@/lib/num-text";
import { cn } from "@/lib/utils";

/**
 * Ô số sửa ngay trong bảng: Enter / rời ô để lưu, Esc bỏ. Đọc số bằng `readNum` như mọi ô khác; không đọc được thì báo và giữ nguyên chữ để sửa, không lưu đại.
 * `onSave(null)` khi xoá trắng (chỉ khi `clearable`).
 */
export function NumCell({ value, kind = "VND", label, onSave, check, clearable, disabled, placeholder = "—", title, onPaste, className }: {
  value?: number | null;
  kind?: NumKind;
  label: string;
  onSave: (v: number | null) => void;
  /** Lý do không nhận số này (vd. giá quá nhỏ) */
  check?: (v: number) => string | undefined;
  clearable?: boolean;
  disabled?: boolean;
  placeholder?: string;
  title?: string;
  onPaste?: (e: React.ClipboardEvent<HTMLInputElement>) => void;
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const reset = () => { setText(null); setBad(false); };
  const commit = () => {
    if (text === null) return;
    const v = readNum(text, kind);
    const why = v === undefined ? NUM_ERROR[kind] : v !== null ? check?.(v) : undefined;
    if (why) { setBad(true); toast.error(why); return; }
    reset();
    if (v === (value ?? null) || (v === null && !clearable)) return;
    onSave(v!);
  };
  return (
    <input
      inputMode="decimal" autoComplete="off" aria-label={label} aria-invalid={bad || undefined} disabled={disabled} title={title} placeholder={placeholder}
      value={text ?? showNum(value, kind)}
      {...selectAllProps}
      onChange={(e) => { setText(e.target.value); setBad(false); }}
      onBlur={commit}
      onPaste={onPaste}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } if (e.key === "Escape") reset(); }}
      className={cn("h-8 w-28 rounded-md border bg-card px-2 text-right tabular-nums disabled:opacity-60", bad && "border-destructive text-destructive", className)}
    />
  );
}

/** Ô số trong form (gửi theo `name`): rời ô thì viết lại số cho dễ đọc; server đọc lại bằng `numField` */
export function NumField({ kind = "VND", defaultValue, onBlur, className, ...rest }: Omit<React.ComponentProps<typeof Input>, "type" | "value" | "defaultValue"> & { kind?: NumKind; defaultValue?: number | null }) {
  return (
    <Input
      {...rest} inputMode="decimal" autoComplete="off" defaultValue={showNum(defaultValue, kind)} className={cn("tabular-nums", className)}
      onBlur={(e) => { const n = readNum(e.target.value, kind); if (n !== null && n !== undefined) e.target.value = showNum(n, kind); onBlur?.(e); }}
    />
  );
}
