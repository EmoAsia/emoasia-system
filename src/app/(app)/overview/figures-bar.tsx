"use client";

import { X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MultiPick } from "@/components/multi-pick";
import { NumCell } from "@/components/num-cell";
import { Button } from "@/components/ui/button";
import { FIGURE_DATES, FIGURE_KEYS, monthsLabel, type FigureDate, type FigureMonths } from "@/lib/domain/tour-figures";

const field = "flex min-w-0 flex-col gap-1 text-xs text-muted-foreground";
const cell = "h-8 rounded-md border bg-card px-2 text-right text-sm text-foreground";
const PARAMS = [...FIGURE_KEYS, "s", "est", "cost", "com"];

/** Bộ lọc và số ước tính, nằm trên địa chỉ nên gửi link là người khác mở đúng số */
export function FiguresBar({ months, options, sales, salesIds, est, cost, com }: {
  months: FigureMonths; options: Record<FigureDate, string[]>; sales: { value: string; label: string }[]; salesIds: string[]; est: number | null; cost: number | null; com: boolean;
}) {
  const router = useRouter(), pathname = usePathname(), sp = useSearchParams();
  const set = (q: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v); else p.delete(k);
    router.push(`${pathname}?${p.toString()}`, { scroll: false });
  };
  const byYear = (ms: string[]) => [...new Set(ms.map((m) => m.slice(0, 4)))].map((y) => ({ label: `Năm ${y}`, options: ms.filter((m) => m.startsWith(y)).map((m) => ({ value: m, label: `${m.slice(5)}/${y}` })) }));
  return (
    <div className="grid grid-cols-2 items-end gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 md:flex md:flex-wrap">
      {FIGURE_KEYS.map((k) => (
        <div key={k} className={`${field} md:w-44`}>{FIGURE_DATES[k]}
          <MultiPick label={FIGURE_DATES[k]} groups={byYear(options[k])} value={months[k] ?? []} text={months[k]?.length ? monthsLabel(months[k]!) : "Tất cả"} onChange={(v) => set({ [k]: v.join(",") })} />
        </div>
      ))}
      <div className={`${field} md:w-40`}>Sales
        <MultiPick label="Sales" groups={[{ options: sales }]} value={salesIds} text={salesIds.length ? sales.filter((x) => salesIds.includes(x.value)).map((x) => x.label).join(", ") : "Tất cả"} onChange={(v) => set({ s: v.join(",") })} />
      </div>
      <div className={field}>Biên ước tính (%)
        <NumCell kind="PCT" label="Biên ước tính (%)" value={est} clearable check={(v) => (v < 0 || v > 100 ? "Nhập từ 0 đến 100" : undefined)} onSave={(v) => set({ est: v === null ? null : String(v) })} className={`${cell} w-full md:w-28`} />
      </div>
      <div className={field}>Chi phí ước tính / tháng
        <NumCell label="Chi phí ước tính / tháng" value={cost} clearable check={(v) => (v < 0 || v > 1e12 ? "Số tiền không hợp lệ" : undefined)} onSave={(v) => set({ cost: v === null ? null : String(v) })} className={`${cell} w-full md:w-36`} />
      </div>
      <label className="flex h-8 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={com} onChange={(e) => set({ com: e.target.checked ? null : "0" })} />
        Trừ hoa hồng
      </label>
      {PARAMS.some((k) => sp.has(k)) && <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => set(Object.fromEntries(PARAMS.map((k) => [k, null])))}><X /> Xoá lọc</Button>}
    </div>
  );
}
