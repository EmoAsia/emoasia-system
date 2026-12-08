"use client";

import { useMemo, useState, useTransition } from "react";
import { Link2, Link2Off, Star } from "lucide-react";
import { toast } from "sonner";
import { linkSupplierProductForm, setPreferredSupplier, setSupplierCost, unlinkSupplierProduct } from "@/app/actions/rates";
import { ActionDialog } from "@/components/action-dialog";
import { Field } from "@/components/form-field";
import { SupplierPicker, type SupplierOption } from "@/components/supplier-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** D22 GĐ2 — NCC ↔ dịch vụ chung và giá NCC sửa ngay trong bảng */

export interface ProductOption {
  id: string;
  code?: string;
  name: string;
  category: string;
}

/** Ô chọn dịch vụ có tìm (theo mã / tên) — gửi `productId` */
function ProductSearch({ options, error }: { options: ProductOption[]; error?: string }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<ProductOption>();
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    if (!k) return options.slice(0, 30);
    return options.filter((o) => `${o.code ?? ""} ${o.name}`.toLowerCase().includes(k)).slice(0, 30);
  }, [q, options]);
  return (
    <div className="space-y-1.5">
      <input type="hidden" name="productId" value={sel?.id ?? ""} />
      <Input id="productSearch" aria-label="Tìm dịch vụ" placeholder="Gõ mã hoặc tên dịch vụ" value={sel ? `${sel.code ? `${sel.code} · ` : ""}${sel.name}` : q} onChange={(e) => { setSel(undefined); setQ(e.target.value); }} aria-invalid={!!error} />
      {!sel && (
        <ul className="max-h-56 overflow-y-auto rounded-md border text-sm" role="listbox" aria-label="Kết quả">
          {list.map((o) => (
            <li key={o.id}>
              <button type="button" className="flex w-full items-baseline gap-2 px-2 py-1.5 text-left hover:bg-muted" onClick={() => setSel(o)}>
                {o.code && <span className="font-mono text-xs text-muted-foreground">{o.code}</span>}
                <span className="min-w-0 flex-1 truncate">{o.name}</span>
                <span className="text-xs text-muted-foreground">{o.category}</span>
              </button>
            </li>
          ))}
          {list.length === 0 && <li className="px-2 py-2 text-muted-foreground">Không tìm thấy</li>}
        </ul>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

/** Gắn NCC vào dịch vụ (trang dịch vụ: chọn NCC; hồ sơ NCC: chọn dịch vụ) */
export function LinkSupplierDialog({
  productId, supplierId, suppliers, products, trigger,
}: {
  productId?: string;
  supplierId?: string;
  suppliers?: SupplierOption[];
  products?: ProductOption[];
  trigger?: React.ReactNode;
}) {
  return (
    <ActionDialog
      trigger={trigger ?? <Button size="sm" variant="outline"><Link2 /> {productId ? "Gắn NCC" : "Gắn dịch vụ"}</Button>}
      title={productId ? "Gắn NCC cung cấp dịch vụ" : "Gắn dịch vụ NCC cung cấp"}
      info="Chỉ dịch vụ chung (xe, guide, vé…) mới gắn nhiều NCC. NCC ưu tiên được chọn sẵn khi tạo dịch vụ điều tour."
      action={linkSupplierProductForm}
      submitLabel="Gắn"
      successMessage="Đã gắn"
    >
      {(e) => (
        <>
          {productId ? <input type="hidden" name="productId" value={productId} /> : (
            <Field label="Dịch vụ *" htmlFor="productSearch" error={e.productId}>
              <ProductSearch options={products ?? []} />
            </Field>
          )}
          {supplierId ? <input type="hidden" name="supplierId" value={supplierId} /> : (
            <Field label="NCC *" htmlFor="supplierName" error={e.supplierName}>
              <SupplierPicker options={suppliers ?? []} />
            </Field>
          )}
          <Field label="Mã / tên bên NCC" htmlFor="supplierRef">
            <Input id="supplierRef" name="supplierRef" />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="preferred" className="size-4" /> NCC ưu tiên cho dịch vụ này
          </label>
        </>
      )}
    </ActionDialog>
  );
}

/** Nút ★ ưu tiên + bỏ gắn */
export function LinkActions({ linkId, preferred, label }: { linkId: string; preferred: boolean; label: string }) {
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex">
      <Button
        variant="ghost" size="icon" disabled={pending}
        aria-label={preferred ? `Bỏ ưu tiên ${label}` : `Đặt ưu tiên ${label}`} title={preferred ? "NCC ưu tiên — bấm để bỏ" : "Đặt làm NCC ưu tiên"}
        onClick={() => start(async () => { const r = await setPreferredSupplier(linkId, !preferred); if (r.error) toast.error(r.error); })}
      >
        <Star className={cn(preferred ? "fill-amber-400 text-amber-500" : "text-muted-foreground")} />
      </Button>
      <Button
        variant="ghost" size="icon" disabled={pending} aria-label={`Bỏ gắn ${label}`} title="Bỏ gắn (giữ lịch sử giá)"
        onClick={() => {
          if (!confirm(`Bỏ gắn ${label}? Các dòng giá cũ vẫn giữ.`)) return;
          start(async () => { const r = await unlinkSupplierProduct(linkId); if (r.error) toast.error(r.error); else toast.success("Đã bỏ gắn"); });
        }}
      >
        <Link2Off />
      </Button>
    </span>
  );
}

/** Ô giá sửa ngay trong bảng: Enter / rời ô để lưu, Esc để huỷ */
export function CostCell({
  supplierId, productId, priceId, cost, currency = "VND", label,
}: {
  supplierId: string;
  productId: string;
  priceId?: string;
  cost?: number;
  currency?: "VND" | "USD";
  label: string;
}) {
  const fmt = (n?: number) => (n === undefined ? "" : n.toLocaleString("en-US"));
  const [v, setV] = useState(fmt(cost));
  const [pending, start] = useTransition();
  const save = () => {
    const raw = v.replace(/[,\s]/g, "");
    if (raw === "" && cost === undefined) return;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || raw === "") { toast.error("Giá không hợp lệ"); setV(fmt(cost)); return; }
    if (n === cost) { setV(fmt(cost)); return; }
    start(async () => {
      const r = await setSupplierCost({ supplierId, productId, priceId, cost: n });
      if (r.error) { toast.error(r.error); setV(fmt(cost)); } else toast.success(priceId ? "Đã sửa giá" : "Đã thêm giá (Thường, đến hết năm)");
    });
  };
  return (
    <span className="inline-flex items-center gap-1">
      <Input
        aria-label={`Giá ${label}`} inputMode="decimal" value={v} disabled={pending} placeholder="—"
        onChange={(e) => setV(e.target.value)} onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } if (e.key === "Escape") { setV(fmt(cost)); } }}
        className={cn("h-8 w-32 text-right tabular-nums", cost === undefined && "border-dashed")}
      />
      <span className="w-8 text-xs text-muted-foreground">{currency}</span>
    </span>
  );
}
