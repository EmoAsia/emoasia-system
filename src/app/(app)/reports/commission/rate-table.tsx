"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { saveCommissionRates } from "@/app/actions/commission-rates";
import { ActionDialog } from "@/components/action-dialog";
import { NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RatePeriod } from "@/lib/domain/commission";
import { addDays } from "@/lib/domain/dates";
import type { ID } from "@/lib/domain/types";

export interface RatePerson { id: ID; name: string; salesCode?: string; periods: RatePeriod[]; key: string }

type Row = { k: number; userId: ID; solo: string; main: string; support: string; from: string; to: string };
/** 0.07 → "7" (không ra 7.000000000000001) */
const pctText = (r: number) => String(Number((r * 100).toFixed(2))).replace(".", ",");
const RATES = [["solo", "Solo (%)"], ["main", "Chính (%)"], ["support", "Phụ (%)"]] as const;

/** Sửa tỷ lệ hoa hồng của mọi sales trong một bảng (Quản trị): mỗi dòng một giai đoạn, như sheet Commission Rate */
export function RatesDialog({ people }: { people: RatePerson[] }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><Pencil /> Sửa tỷ lệ</Button>}
      title="Tỷ lệ hoa hồng"
      info="Tính theo ngày tour kết thúc. Ngày để trống = không giới hạn. Đổi tỷ lệ: điền Đến ngày ở dòng cũ rồi thêm dòng mới. Sales nghỉ việc: điền Đến ngày. Ngày không có dòng nào thì hoa hồng bằng 0. Tour đã Hoàn tất giữ số đã chốt."
      action={saveCommissionRates}
      submitLabel="Lưu tỷ lệ"
      className="sm:max-w-4xl"
    >
      {(e) => <Rows people={people} error={e.rates} />}
    </ActionDialog>
  );
}

function Rows({ people, error }: { people: RatePerson[]; error?: string }) {
  const [rows, setRows] = useState<Row[]>(() =>
    people.flatMap((p) => p.periods.map((x) => ({ userId: p.id, solo: pctText(x.solo), main: pctText(x.main), support: pctText(x.support), from: x.from ?? "", to: x.to ?? "" }))).map((r, k) => ({ k, ...r })),
  );
  const [next, setNext] = useState(rows.length);
  const set = (k: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.k === k ? { ...r, ...patch } : r)));
  const add = (r: Omit<Row, "k">, after?: number) => {
    setRows((rs) => { const i = after === undefined ? rs.length : rs.findIndex((x) => x.k === after) + 1; return [...rs.slice(0, i), { ...r, k: next }, ...rs.slice(i)]; });
    setNext(next + 1);
  };
  const label = (id: ID) => { const p = people.find((x) => x.id === id); return p ? p.salesCode ?? p.name : "dòng mới"; };
  return (
    <div className="grid gap-2">
      <input type="hidden" name="rates" value={JSON.stringify(rows.map(({ k: _k, ...r }) => r))} />
      <input type="hidden" name="seen" value={JSON.stringify(Object.fromEntries(people.map((p) => [p.id, p.key])))} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1 pr-1.5 font-medium">Sales</th>
              {RATES.map(([, l]) => <th key={l} className="py-1 pr-1.5 font-medium">{l}</th>)}
              <th className="py-1 pr-1.5 font-medium">Từ ngày</th>
              <th className="py-1 pr-1.5 font-medium">Đến ngày</th>
              <th className="py-1" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.k} className="border-t">
                <td className="py-1.5 pr-1.5">
                  <NativeSelect aria-label={`Sales, ${label(r.userId)}`} className="h-8 w-44 px-2" value={r.userId} onChange={(e) => set(r.k, { userId: e.target.value })}>
                    <option value="">Chọn sales</option>
                    {people.map((p) => <option key={p.id} value={p.id}>{[p.salesCode, p.name].filter(Boolean).join(" · ")}</option>)}
                  </NativeSelect>
                </td>
                {RATES.map(([f, l]) => (
                  <td key={f} className="py-1.5 pr-1.5"><Input aria-label={`${l}, ${label(r.userId)}`} inputMode="decimal" className="h-8 w-16 px-2 tabular-nums" value={r[f]} onChange={(e) => set(r.k, { [f]: e.target.value })} /></td>
                ))}
                <td className="py-1.5 pr-1.5"><Input aria-label={`Từ ngày, ${label(r.userId)}`} type="date" className="h-8 w-36 px-2" value={r.from} onChange={(e) => set(r.k, { from: e.target.value })} /></td>
                <td className="py-1.5 pr-1.5"><Input aria-label={`Đến ngày, ${label(r.userId)}`} type="date" className="h-8 w-36 px-2" value={r.to} onChange={(e) => set(r.k, { to: e.target.value })} /></td>
                <td className="py-1.5 text-right whitespace-nowrap">
                  <Button type="button" variant="ghost" size="icon" className="size-8" title="Thêm giai đoạn tiếp theo" aria-label={`Thêm giai đoạn cho ${label(r.userId)}`} onClick={() => add({ ...r, from: r.to ? addDays(r.to, 1) : "", to: "" }, r.k)}><Plus className="size-4" /></Button>
                  <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={`Xoá dòng ${label(r.userId)}`} onClick={() => setRows((rs) => rs.filter((x) => x.k !== r.k))}><Trash2 className="size-4" /></Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div><Button type="button" variant="outline" size="sm" onClick={() => add({ userId: "", solo: "", main: "", support: "", from: "", to: "" })}><Plus className="size-4" /> Thêm dòng</Button></div>
    </div>
  );
}
