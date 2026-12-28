"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InfoTip } from "@/components/info-tip";
import { PRODUCT_CATEGORY_LABEL, type ProductCategory } from "@/lib/domain/catalog";
import type { MissingItem, ServicePick } from "@/lib/domain/service-suggest";
import { runs, wholeKind } from "@/lib/domain/tick-grid";

export type ServiceSuggestion = ServicePick & { name: string; category: ProductCategory };

/** "1–3, 5" — không gắn ngày: nước, tips cả tour; khoản thu 1 lần; còn lại chưa chọn ngày */
const WHOLE_TEXT = { daily: "Cả tour", once: "1 lần", dated: "Chưa chọn ngày" };
const daysText = (days: number[], c: ProductCategory) => (days.length ? runs(days).map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ") : WHOLE_TEXT[wholeKind(c)]);

/**
 * Hộp duyệt của nút Dùng AI ở tab Tính giá: dịch vụ AI chọn trong danh mục (mặc định tick hết) + mục danh mục chưa có.
 * Lý do / mục thiếu chỉ hiện ở đây, không lưu vào báo giá. Bấm Thêm → màn soạn tạo dòng như khi tick ở bảng.
 */
export function AiServicesDialog({ open, onOpenChange, picks, missing, onAdd }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  picks: ServiceSuggestion[];
  missing: MissingItem[];
  onAdd: (picked: ServiceSuggestion[]) => void;
}) {
  const [off, setOff] = useState<Set<string>>(new Set());
  const chosen = picks.filter((p) => !off.has(p.productId));
  const sorted = [...picks].sort((a, b) => (a.days[0] ?? 999) - (b.days[0] ?? 999));
  const toggle = (id: string) => setOff((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) setOff(new Set()); onOpenChange(v); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center">
            Gợi ý dịch vụ ({picks.length})
            <InfoTip>AI chọn trong danh mục theo chương trình đang có; chương trình không đổi. Số lượng, giá tính như khi tick ở bảng. Lý do và mục chưa có chỉ hiện ở đây.</InfoTip>
          </DialogTitle>
        </DialogHeader>
        {sorted.length > 0 && (
          <div className="divide-y rounded-lg border">
            <div className="grid grid-cols-[1.5rem_minmax(0,1fr)_5.5rem] gap-x-3 bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground">
              <span />
              <span>Dịch vụ</span>
              <span>Ngày</span>
            </div>
            {sorted.map((p) => (
              <label key={p.productId} className="grid cursor-pointer grid-cols-[1.5rem_minmax(0,1fr)_5.5rem] items-start gap-x-3 px-3 py-2 text-sm hover:bg-muted/30">
                <input type="checkbox" className="mt-0.5 size-4" checked={!off.has(p.productId)} onChange={() => toggle(p.productId)} aria-label={p.name} />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block text-xs text-muted-foreground">{PRODUCT_CATEGORY_LABEL[p.category] ?? p.category}{p.reason ? ` · ${p.reason}` : ""}</span>
                </span>
                <span className="tabular-nums">{daysText(p.days, p.category)}</span>
              </label>
            ))}
          </div>
        )}
        {missing.length > 0 && (
          <div className="space-y-1">
            <p className="text-sm font-medium">Không có trong danh mục ({missing.length})</p>
            <ul className="list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
              {missing.map((m, i) => <li key={i}>{m.day ? `Ngày ${m.day}: ` : ""}{m.item}</li>)}
            </ul>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Huỷ</Button>
          <Button disabled={!chosen.length} onClick={() => { onAdd(chosen); setOff(new Set()); }}>Thêm ({chosen.length})</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
