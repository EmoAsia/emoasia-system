"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const shift = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const label = (m: string) => `Tháng ${m.slice(5)}/${m.slice(0, 4)}`;

/** Chọn tháng (?m=YYYY-MM): 12 tháng trước tới 6 tháng sau tháng hiện tại, nới tới `from` / `to` khi dữ liệu xa hơn */
export function MonthPicker({ value, current, from, to, keepScroll }: { value: string; current: string; from?: string; to?: string; /** Ô đặt giữa trang: đổi tháng không nhảy lên đầu */ keepScroll?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // Tháng mở từ link (báo cáo cũ hơn 12 tháng) vẫn phải nằm trong danh sách
  const ends = [shift(current, -12), shift(current, 6), value, from, to].filter((x): x is string => !!x).sort();
  const months: string[] = [];
  for (let m = ends.at(-1)!; m >= ends[0]; m = shift(m, -1)) months.push(m);
  const go = (m: string) => {
    const p = new URLSearchParams(params);
    p.set("m", m);
    router.push(`${pathname}?${p.toString()}`, { scroll: !keepScroll });
  };
  const step = (n: number, text: string, icon: React.ReactNode) => (
    <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label={text} title={text} disabled={!months.includes(shift(value, n))} onClick={() => go(shift(value, n))}>{icon}</Button>
  );
  return (
    <div className="flex items-center">
      {step(-1, "Tháng trước", <ChevronLeft />)}
      <Select value={value} onValueChange={go}>
        <SelectTrigger size="sm" aria-label="Chọn tháng" className="w-40">
          <SelectValue>{label(value)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {months.map((m) => (
            <SelectItem key={m} value={m}>
              {label(m)}
              {m === current ? " (nay)" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {step(1, "Tháng sau", <ChevronRight />)}
    </div>
  );
}
