"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { quickCreateOption } from "@/app/actions/catalog-grid";
import { Field } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Product, ProductPrice } from "@/lib/domain/catalog";
import { parseMoney } from "@/lib/domain/catalog-grid";

/**
 * Bảng tick báo giá: gõ lựa chọn chưa có (hạng phòng, loại xe, set menu…) → tạo ngay trong dịch vụ đó,
 * kèm giá vốn khung đang phủ ngày dùng. Lựa chọn mới gắn cờ "cần rà" (CATALOG.md §8b).
 */
export function QuickOptionDialog({
  fromId, groupName, date, cost, onClose, onCreated,
}: {
  fromId: string;
  groupName: string;
  date?: string;
  cost: number;
  onClose: () => void;
  onCreated: (p: Product, price: ProductPrice | undefined, cost: number | null, existing: boolean) => void;
}) {
  const [label, setLabel] = useState("");
  const [costText, setCostText] = useState(cost ? cost.toLocaleString("vi-VN") : "");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const submit = () => {
    const c = parseMoney(costText);
    if (c === undefined) { setError("Giá không hợp lệ"); return; }
    start(async () => {
      const r = await quickCreateOption(fromId, label, c, date ?? null);
      if (r.error || !r.product) { setError(r.error ?? "Không tạo được"); return; }
      toast.success(r.existing ? `Đã có “${label.trim()}” — đã chọn lựa chọn này` : `Đã tạo “${label.trim()}” — chờ quản lý rà lại`);
      onCreated(r.product, r.price, r.existing ? null : c, !!r.existing);
    });
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Lựa chọn mới — {groupName}</DialogTitle></DialogHeader>
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Field label="Tên lựa chọn *" htmlFor="qo-label" error={error}>
            <Input id="qo-label" autoFocus value={label} onChange={(e) => { setLabel(e.target.value); setError(undefined); }} placeholder="Suite · 45 chỗ · Set menu C" />
          </Field>
          <Field label="Giá vốn" htmlFor="qo-cost" info="Ghi vào danh mục cho mùa đang áp dụng ở ngày của dòng; để trống nếu chưa biết. Quản lý / Ops Manager sẽ rà và bổ sung các mùa khác.">
            <Input id="qo-cost" inputMode="decimal" value={costText} onChange={(e) => setCostText(e.target.value)} placeholder="—" className="text-right tabular-nums" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>Huỷ</Button>
            <Button type="submit" size="sm" disabled={pending || !label.trim()}>Tạo &amp; dùng</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
