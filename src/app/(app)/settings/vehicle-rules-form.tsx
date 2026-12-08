"use client";

import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { saveVehicleRules } from "@/app/actions/settings";
import { InlineActionForm } from "@/components/action-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DEFAULT_VEHICLE_RULES, normVehicleRules, type VehicleRule } from "@/lib/domain/quote-auto";

type Row = { maxPax: string; seats: string; count: string };
const toRows = (rs: VehicleRule[]): Row[] => rs.map((r) => ({ maxPax: r.maxPax === null ? "" : String(r.maxPax), seats: String(r.seats), count: String(r.count) }));
const num = (v: string) => (v.trim() === "" ? NaN : Number(v));

/** Bảng quy tắc chọn xe: đoàn đến N khách → số xe × loại xe (chỗ). Dòng để trống "Đến số khách" = từ mức trước trở lên. */
export function VehicleRulesForm({ rules }: { rules?: VehicleRule[] }) {
  return (
    <InlineActionForm action={saveVehicleRules} submitLabel="Lưu quy tắc xe">
      {(e) => <Rows initial={normVehicleRules(rules)} error={e.vehicleRules} />}
    </InlineActionForm>
  );
}

function Rows({ initial, error }: { initial: VehicleRule[]; error?: string }) {
  const [rows, setRows] = useState<Row[]>(() => toRows(initial));
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const value = JSON.stringify(rows.map((r) => ({ maxPax: r.maxPax.trim() === "" ? null : num(r.maxPax), seats: num(r.seats), count: num(r.count) })));
  // "Từ" của mỗi dòng = mốc dòng trước + 1 (theo thứ tự đang nhập)
  const fromOf = (i: number) => (i === 0 ? 1 : Number.isFinite(num(rows[i - 1].maxPax)) ? num(rows[i - 1].maxPax) + 1 : null);
  return (
    <div className="col-span-full grid gap-2">
      <input type="hidden" name="vehicleRules" value={value} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[300px] text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1 pr-1.5 font-medium">Số khách</th>
              <th className="py-1 pr-1.5 font-medium">Đến (khách)</th>
              <th className="py-1 pr-1.5 font-medium">Số xe</th>
              <th className="py-1 pr-1.5 font-medium">Loại xe (chỗ)</th>
              <th className="py-1" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const from = fromOf(i);
              return (
                <tr key={i} className="border-t">
                  <td className="py-1.5 pr-1.5 tabular-nums text-muted-foreground">
                    {from ?? "…"}
                    {r.maxPax.trim() === "" ? " trở lên" : ` – ${r.maxPax}`}
                  </td>
                  <td className="py-1.5 pr-1.5">
                    <Input aria-label={`Đến số khách, dòng ${i + 1}`} inputMode="numeric" className="h-8 w-16 px-2" value={r.maxPax} placeholder="trở lên" onChange={(e) => set(i, { maxPax: e.target.value })} />
                  </td>
                  <td className="py-1.5 pr-1.5">
                    <Input aria-label={`Số xe, dòng ${i + 1}`} inputMode="numeric" className="h-8 w-14 px-2" value={r.count} onChange={(e) => set(i, { count: e.target.value })} />
                  </td>
                  <td className="py-1.5 pr-1.5">
                    <Input aria-label={`Loại xe (chỗ), dòng ${i + 1}`} inputMode="numeric" className="h-8 w-14 px-2" value={r.seats} onChange={(e) => set(i, { seats: e.target.value })} />
                  </td>
                  <td className="py-1.5 text-right">
                    <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={`Xoá dòng ${i + 1}`} disabled={rows.length <= 1} onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}>
                      <Trash2 className="size-4" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setRows((rs) => [...rs, { maxPax: "", seats: "", count: "1" }])}>
          <Plus className="size-4" /> Thêm dòng
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setRows(toRows(DEFAULT_VEHICLE_RULES))}>
          <RotateCcw className="size-4" /> Về mặc định (như sheet)
        </Button>
      </div>
    </div>
  );
}
