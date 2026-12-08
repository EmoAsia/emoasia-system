"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { saveKpiTiers } from "@/app/actions/settings";
import { ActionDialog } from "@/components/action-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { KpiTier } from "@/lib/domain/types";
import { money } from "@/lib/format";

type Row = { name: string; minRevenue: string; bonus: string; bonusPercent: string };
const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/[.,\s]/g, "")));
const dec = (v: string) => (v.trim() === "" ? 0 : Number(v.replace(",", ".")));

/** Sửa bảng bậc thưởng KPI (Quản trị + Quản lý): mỗi dòng = doanh thu tháng từ … → thưởng cố định hoặc % doanh thu */
export function KpiTiersDialog({ tiers }: { tiers: KpiTier[] }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><Pencil /> Sửa bậc</Button>}
      title="Bậc thưởng KPI"
      info="Đạt mức doanh thu nào thì thưởng theo bậc cao nhất đạt được. Thưởng = số tiền cố định + % doanh thu (thường chỉ bậc cao nhất dùng %). Đổi bậc áp dụng cho báo cáo mọi tháng và bảng lương tạo sau; bảng lương đã tạo giữ số cũ."
      action={saveKpiTiers}
      submitLabel="Lưu bậc KPI"
      className="sm:max-w-2xl"
    >
      {(e) => <Rows initial={tiers} error={e.kpiTiers} />}
    </ActionDialog>
  );
}

function Rows({ initial, error }: { initial: KpiTier[]; error?: string }) {
  const [rows, setRows] = useState<Row[]>(() =>
    [...initial].sort((a, b) => a.minRevenue - b.minRevenue).map((t) => ({ name: t.name, minRevenue: String(t.minRevenue), bonus: String(t.bonus), bonusPercent: t.bonusPercent ? String(t.bonusPercent) : "" })),
  );
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const value = JSON.stringify(rows.map((r) => ({ name: r.name.trim(), minRevenue: num(r.minRevenue), bonus: num(r.bonus || "0"), bonusPercent: dec(r.bonusPercent) })));
  return (
    <div className="grid gap-2">
      <input type="hidden" name="kpiTiers" value={value} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1 pr-1.5 font-medium">Mức</th>
              <th className="py-1 pr-1.5 font-medium">Doanh thu từ (đ)</th>
              <th className="py-1 pr-1.5 font-medium">Thưởng (đ)</th>
              <th className="py-1 pr-1.5 font-medium">+ % doanh thu</th>
              <th className="py-1" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t align-top">
                <td className="py-1.5 pr-1.5"><Input aria-label={`Tên mức, dòng ${i + 1}`} className="h-8 w-24 px-2" value={r.name} onChange={(e) => set(i, { name: e.target.value })} /></td>
                <td className="py-1.5 pr-1.5">
                  <Input aria-label={`Doanh thu từ, dòng ${i + 1}`} inputMode="numeric" className="h-8 w-36 px-2 tabular-nums" value={r.minRevenue} onChange={(e) => set(i, { minRevenue: e.target.value })} />
                  {Number.isFinite(num(r.minRevenue)) && <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">{money(num(r.minRevenue))}</div>}
                </td>
                <td className="py-1.5 pr-1.5"><Input aria-label={`Thưởng, dòng ${i + 1}`} inputMode="numeric" className="h-8 w-28 px-2 tabular-nums" value={r.bonus} onChange={(e) => set(i, { bonus: e.target.value })} /></td>
                <td className="py-1.5 pr-1.5"><Input aria-label={`% doanh thu, dòng ${i + 1}`} inputMode="decimal" className="h-8 w-16 px-2 tabular-nums" value={r.bonusPercent} placeholder="0" onChange={(e) => set(i, { bonusPercent: e.target.value })} /></td>
                <td className="py-1.5 text-right">
                  <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={`Xoá dòng ${i + 1}`} disabled={rows.length <= 1} onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}>
                    <Trash2 className="size-4" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => setRows((rs) => [...rs, { name: `KPI ${rs.length + 1}`, minRevenue: "", bonus: "0", bonusPercent: "" }])}>
          <Plus className="size-4" /> Thêm bậc
        </Button>
      </div>
    </div>
  );
}
