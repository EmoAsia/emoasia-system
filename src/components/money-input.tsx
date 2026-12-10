"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { formatThousands } from "@/lib/domain/money-text";
import { cn } from "@/lib/utils";

type Props = Omit<React.ComponentProps<typeof Input>, "value" | "defaultValue" | "onChange" | "type"> & {
  /** Có value + onChange → điều khiển từ ngoài (chuỗi số, không dấu) */
  value?: string;
  onChange?: (digits: string) => void;
  defaultValue?: string | number;
};

/** Ô tiền VND: hiện "17.940.000" khi gõ; server bỏ dấu chấm (stripThousands) */
export function MoneyInput({ value, onChange, defaultValue, className, ...rest }: Props) {
  const [inner, setInner] = useState(() => formatThousands(String(defaultValue ?? "")));
  const shown = value !== undefined ? formatThousands(value) : inner;
  return (
    <Input
      {...rest}
      inputMode="numeric"
      autoComplete="off"
      value={shown}
      onChange={(e) => {
        const f = formatThousands(e.target.value);
        if (value === undefined) setInner(f);
        onChange?.(f.replace(/\D/g, ""));
      }}
      className={cn("tabular-nums", className)}
    />
  );
}
