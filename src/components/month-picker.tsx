"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** Chọn tháng (?m=YYYY-MM) — 12 tháng trước & 6 tháng sau tháng hiện tại */
export function MonthPicker({ value, current }: { value: string; current: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [cy, cm] = current.split("-").map(Number);
  const months: string[] = [];
  for (let i = 6; i >= -12; i--) {
    const d = new Date(cy, cm - 1 + i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return (
    <Select
      value={value}
      onValueChange={(v) => {
        const p = new URLSearchParams(params);
        p.set("m", v);
        router.push(`${pathname}?${p.toString()}`);
      }}
    >
      <SelectTrigger size="sm" aria-label="Chọn tháng" className="w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {months.map((m) => (
          <SelectItem key={m} value={m}>
            Tháng {m.slice(5)}/{m.slice(0, 4)}
            {m === current ? " (nay)" : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
