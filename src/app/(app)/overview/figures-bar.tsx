"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { NativeSelect } from "@/components/form-field";
import { NumCell } from "@/components/num-cell";
import { Input } from "@/components/ui/input";
import { FIGURE_DATES, FIGURE_SPANS, type FigureDate, type FigureSpan } from "@/lib/domain/tour-figures";

const field = "flex min-w-0 flex-col gap-1 text-xs text-muted-foreground";
const cell = "h-8 rounded-md border bg-card px-2 text-right text-sm text-foreground";

/** Bộ lọc và số ước tính, nằm trên địa chỉ nên gửi link là người khác mở đúng số */
export function FiguresBar({ span, by, sales, salesId, range, est, cost, com }: {
  span: FigureSpan; by: FigureDate; sales: { id: string; name: string }[]; salesId: string; range: [string, string]; est: number | null; cost: number | null; com: boolean;
}) {
  const router = useRouter(), pathname = usePathname(), sp = useSearchParams();
  const set = (q: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(q)) if (v === null || v === "") p.delete(k); else p.set(k, v);
    router.push(`${pathname}?${p.toString()}`, { scroll: false });
  };
  // Vào Tuỳ chọn thì giữ khoảng đang xem để sửa tiếp
  const setSpan = (k: string) => set(k === "c" ? { k, from: range[0], to: range[1] } : { k: k === "m" ? null : k, from: null, to: null });
  return (
    <div className="grid grid-cols-2 items-end gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 sm:flex sm:flex-wrap">
      <label className={field}>Kỳ
        <NativeSelect className="h-8 sm:w-28" value={span} onChange={(e) => setSpan(e.target.value)}>
          {Object.entries(FIGURE_SPANS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </NativeSelect>
      </label>
      {span === "c" && (["from", "to"] as const).map((k, i) => (
        <label key={k} className={field}>{i ? "Đến ngày" : "Từ ngày"}
          <Input key={range[i]} type="date" className="h-8 sm:w-36" defaultValue={range[i]} onBlur={(e) => { if (e.target.value && e.target.value !== range[i]) set({ [k]: e.target.value }); }} />
        </label>
      ))}
      <label className={field}>Tính theo
        <NativeSelect className="h-8 sm:w-32" value={by} onChange={(e) => set({ by: e.target.value === "endDate" ? null : e.target.value })}>
          {Object.entries(FIGURE_DATES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </NativeSelect>
      </label>
      <label className={field}>Sales
        <NativeSelect className="h-8 sm:w-40" value={salesId} onChange={(e) => set({ s: e.target.value })}>
          <option value="">Tất cả</option>
          {sales.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </NativeSelect>
      </label>
      <div className={`${field} sm:ml-auto`}>Biên ước tính (%)
        <NumCell kind="PCT" label="Biên ước tính (%)" value={est} clearable check={(v) => (v < 0 || v > 100 ? "Nhập từ 0 đến 100" : undefined)} onSave={(v) => set({ est: v === null ? null : String(v) })} className={`${cell} sm:w-24`} />
      </div>
      <div className={field}>Chi phí ước tính / tháng
        <NumCell label="Chi phí ước tính / tháng" value={cost} clearable check={(v) => (v < 0 || v > 1e12 ? "Số tiền không hợp lệ" : undefined)} onSave={(v) => set({ cost: v === null ? null : String(v) })} className={`${cell} sm:w-36`} />
      </div>
      <label className="flex h-8 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={com} onChange={(e) => set({ com: e.target.checked ? null : "0" })} />
        Trừ hoa hồng
      </label>
    </div>
  );
}
