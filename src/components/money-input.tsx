"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { formatThousands, formatUsdText, stripThousands, typeUsd } from "@/lib/domain/money-text";
import { cn } from "@/lib/utils";

type Props = Omit<React.ComponentProps<typeof Input>, "value" | "defaultValue" | "onChange" | "type"> & {
  /** Có value + onChange → điều khiển từ ngoài (chuỗi số không dấu phân cách: "17940000", USD "1250.5") */
  value?: string;
  onChange?: (v: string) => void;
  defaultValue?: string | number;
  /** USD: nhận 2 số lẻ, hiện "1,250.50" */
  currency?: "VND" | "USD";
};

/** Ô tiền: tự thêm dấu phân cách khi gõ; server đọc lại bằng stripThousands */
export function MoneyInput({ value, onChange, defaultValue, className, currency = "VND", ...rest }: Props) {
  const usd = currency === "USD";
  const fmt = (v: string) => (usd ? formatUsdText(v) : formatThousands(String(stripThousands(v)).split(".")[0]));
  const [inner, setInner] = useState(() => String(defaultValue ?? ""));
  const shown = fmt(value !== undefined ? value : inner);
  // Sửa giữa số: giữ con trỏ đúng chỗ (đếm chữ số bên phải) dù dấu phân cách vừa thêm / bớt
  const ref = useRef<HTMLInputElement>(null);
  const right = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || right.current === null || document.activeElement !== el) return;
    let i = shown.length;
    for (let n = right.current; i > 0 && n > 0; i--) if (/[\d.]/.test(shown[i - 1]) && (usd || shown[i - 1] !== ".")) n--;
    el.setSelectionRange(i, i);
    right.current = null;
  });
  return (
    <Input
      {...rest}
      ref={ref}
      inputMode={usd ? "decimal" : "numeric"}
      autoComplete="off"
      value={shown}
      onChange={(e) => {
        const raw = e.target.value;
        const next = usd ? typeUsd(raw, shown) : raw.replace(/\D/g, "");
        const at = e.target.selectionStart ?? raw.length;
        right.current = at >= raw.length ? 0 : raw.slice(at).replace(usd ? /[^\d.]/g : /\D/g, "").length;
        if (value === undefined) setInner(next);
        onChange?.(next);
      }}
      className={cn("tabular-nums", className)}
    />
  );
}

/**
 * MoneyInput cho state kiểu số: ô giữ đúng chữ đang gõ ("99.", trống), bên ngoài chỉ nhận số — ép String(number) ngược vào ô
 * thì gõ 99.5 thành 995. Ô trống báo null; `value` bị sửa từ ngoài (đổi tiền tệ, giới hạn 100%) thì ô theo số mới.
 */
export function AmountInput({ value, onValue, onBlur, ...rest }: Omit<Props, "value" | "onChange" | "defaultValue"> & { value: number | null | undefined; onValue: (n: number | null) => void }) {
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const typed = text === "" ? null : Number(text);
  const shown = typing && (typed ?? (value == null ? null : 0)) === (value ?? null) ? text : value == null ? "" : String(value);
  return (
    <MoneyInput
      {...rest}
      value={shown}
      onChange={(v) => { setTyping(true); setText(v); onValue(v === "" ? null : Number(v)); }}
      onBlur={(e) => { setTyping(false); onBlur?.(e); }}
    />
  );
}
