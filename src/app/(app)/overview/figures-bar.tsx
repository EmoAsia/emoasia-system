"use client";

import { X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { NativeSelect } from "@/components/form-field";
import { Seg } from "@/components/lean";
import { MultiPick } from "@/components/multi-pick";
import { NumCell } from "@/components/num-cell";
import { Button } from "@/components/ui/button";
import { FIGURE_DATES, type FigureDate, type FigureSpan } from "@/lib/domain/tour-figures";
import { cn } from "@/lib/utils";

const field = "flex min-w-0 flex-col gap-1 text-xs text-muted-foreground";
const cell = "h-8 rounded-md border bg-card px-2 text-right text-sm text-foreground";
const PARAMS = ["y", "t", "by", "s", "est", "cost", "com"];
const QUARTERS = [1, 2, 3, 4].map((q) => ({ id: `q${q}`, label: `Q${q}`, name: `Quý ${q}` }));
const MONTHS = Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), label: `T${i + 1}`, name: `Tháng ${i + 1}` }));

/** Kỳ, sales và số ước tính, nằm trên địa chỉ nên gửi link là người khác mở đúng số */
export function FiguresBar({ span, years, by, sales, salesIds, est, cost, com }: {
  span: FigureSpan; years: string[]; by: FigureDate; sales: { value: string; label: string }[]; salesIds: string[]; est: number | null; cost: number | null; com: boolean;
}) {
  const router = useRouter(), pathname = usePathname(), sp = useSearchParams();
  const set = (q: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v); else p.delete(k);
    router.push(`${pathname}?${p.toString()}`, { scroll: false });
  };
  // Đổi năm giữ nguyên tháng / quý để so cùng kỳ
  const part = (id: string, label: string, name: string) => (
    <button key={id} type="button" role="radio" aria-label={name} aria-checked={span.part === id} onClick={() => set({ y: span.year, t: id || null })}
      className={cn("h-8 rounded-md border px-1 text-sm font-medium sm:px-2.5 whitespace-nowrap tabular-nums transition-colors", span.part === id ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
      {label}
    </button>
  );
  return (
    <div className="space-y-3 rounded-xl border bg-card px-4 py-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className={field}>Tính theo
          <Seg label="Tính theo" value={by} onChange={(v) => set({ by: v === "endDate" ? null : v })} options={(Object.keys(FIGURE_DATES) as FigureDate[]).map((id) => ({ id, label: FIGURE_DATES[id] }))} />
        </div>
        <label className={field}>Năm
          <NativeSelect className="h-8 w-28" value={span.year} onChange={(e) => set({ y: e.target.value, t: e.target.value === "all" ? null : span.part || null })}>
            <option value="all">Tất cả</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </NativeSelect>
        </label>
        {span.year !== "all" && (
          <div role="radiogroup" aria-label="Kỳ trong năm" className="flex flex-col gap-1.5 max-sm:w-full sm:flex-row sm:flex-wrap sm:gap-x-3">
            <div className="grid grid-cols-[1.4fr_repeat(4,1fr)] gap-1 sm:flex">{part("", "Cả năm", "Cả năm")}{QUARTERS.map((q) => part(q.id, q.label, q.name))}</div>
            <div className="grid grid-cols-6 gap-1 sm:flex sm:flex-wrap">{MONTHS.map((m) => part(m.id, m.label, m.name))}</div>
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 items-end gap-x-4 gap-y-3 border-t pt-3 md:flex md:flex-wrap">
        <div className={`${field} md:w-48`}>Sales
          <MultiPick label="Sales" options={sales} value={salesIds} text={salesIds.length ? sales.filter((x) => salesIds.includes(x.value)).map((x) => x.label).join(", ") : "Tất cả"} onChange={(v) => set({ s: v.join(",") })} />
        </div>
        <div className={field}>Biên ước tính (%)
          <NumCell kind="PCT" label="Biên ước tính (%)" value={est} clearable check={(v) => (v < 0 || v > 100 ? "Nhập từ 0 đến 100" : undefined)} onSave={(v) => set({ est: v === null ? null : String(v) })} className={`${cell} w-full md:w-28`} />
        </div>
        <div className={field}>Chi phí ước tính / tháng
          <NumCell label="Chi phí ước tính / tháng" value={cost} clearable check={(v) => (v < 0 || v > 1e12 ? "Số tiền không hợp lệ" : undefined)} onSave={(v) => set({ cost: v === null ? null : String(v) })} className={`${cell} w-full md:w-40`} />
        </div>
        <label className="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={com} onChange={(e) => set({ com: e.target.checked ? null : "0" })} />
          Trừ hoa hồng
        </label>
        {PARAMS.some((k) => sp.has(k)) && <Button variant="ghost" size="sm" className="justify-self-start md:ml-auto" onClick={() => set(Object.fromEntries(PARAMS.map((k) => [k, null])))}><X /> Xoá lọc</Button>}
      </div>
    </div>
  );
}
