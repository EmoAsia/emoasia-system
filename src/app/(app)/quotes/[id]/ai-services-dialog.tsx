"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InfoTip } from "@/components/info-tip";
import type { ServiceAiResult } from "@/app/actions/quote-ai";
import { PRODUCT_CATEGORY_LABEL, type ProductCategory } from "@/lib/domain/catalog";
import type { ServicePick } from "@/lib/domain/service-suggest";
import { runs, wholeKind } from "@/lib/domain/tick-grid";
import { money } from "@/lib/format";

/** "1–3, 5" — không gắn ngày: nước, tips cả tour; khoản thu 1 lần; còn lại chưa chọn ngày */
const WHOLE_TEXT = { daily: "Cả tour", once: "1 lần", dated: "Chưa chọn ngày" };
const daysText = (days: number[], c: ProductCategory) => (days.length ? runs(days).map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ") : WHOLE_TEXT[wholeKind(c)]);

const List = ({ title, items }: { title: string; items?: string[] }) => !items?.length ? null : (
  <div className="space-y-1">
    <p className="text-sm font-medium">{title} ({items.length})</p>
    <ul className="list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
  </div>
);

/**
 * Hộp duyệt của nút AI tính giá: dịch vụ AI chọn (mặc định tick hết) kèm vốn, câu cần trả lời, chỗ AI đã đoán.
 * Bấm Thêm mới vào báo giá; câu hỏi và chỗ đoán chỉ hiện ở đây, không lưu vào báo giá.
 */
export function AiServicesDialog({ onOpenChange, result, picks, onAdd }: {
  onOpenChange: (v: boolean) => void;
  result: ServiceAiResult;
  picks: ServicePick[];
  onAdd: (picked: ServicePick[]) => void;
}) {
  const [off, setOff] = useState<Set<string>>(new Set());
  const chosen = picks.filter((p) => !off.has(p.key));
  const toggle = (k: string) => setOff((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const grid = "grid grid-cols-[1rem_minmax(0,1fr)_2.25rem_4.75rem] gap-x-2 px-2 sm:grid-cols-[1.5rem_minmax(0,1fr)_4rem_6.5rem] sm:gap-x-3 sm:px-3";
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center">
            Gợi ý dịch vụ ({picks.length})
            <InfoTip>AI chọn theo chương trình đang có, tra giá trong danh mục và hợp đồng khách sạn. Chương trình và dịch vụ đã chọn không đổi. Số lượng, giá do app tính.</InfoTip>
          </DialogTitle>
        </DialogHeader>
        {result.partial && <p className="text-sm text-amber-700 dark:text-amber-300">AI dừng giữa chừng, danh sách có thể chưa đủ</p>}
        <List title="Cần trả lời" items={result.questions} />
        {picks.length > 0 && (
          <div className="divide-y rounded-lg border">
            <div className={`${grid} bg-muted/40 py-1.5 text-xs font-medium text-muted-foreground`}>
              <span /><span>Dịch vụ</span><span>Ngày</span><span className="text-right">Vốn</span>
            </div>
            {picks.map((p) => (
              <label key={p.key} className={`${grid} cursor-pointer items-start py-2 text-sm hover:bg-muted/30`}>
                <input type="checkbox" className="mt-0.5 size-4" checked={!off.has(p.key)} onChange={() => toggle(p.key)} aria-label={p.name} />
                <span className="min-w-0">
                  <span className="block font-medium break-words">{p.name}</span>
                  <span className="block text-xs text-muted-foreground">{PRODUCT_CATEGORY_LABEL[p.category] ?? p.category}{p.lines.some((l) => !l.productId) ? " · không có trong danh mục" : ""}</span>
                </span>
                <span className="tabular-nums">{daysText(p.days, p.category)}</span>
                <span className="text-right tabular-nums">{p.noPrice ? <span className="text-amber-700 dark:text-amber-300">Chưa có giá</span> : money(p.cost)}</span>
              </label>
            ))}
          </div>
        )}
        <List title="Cảnh báo" items={result.notes} />
        <List title="Chỗ AI đã đoán" items={result.assumptions} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Huỷ</Button>
          <Button disabled={!chosen.length} onClick={() => onAdd(chosen)}>Thêm ({chosen.length})</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
