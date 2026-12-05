"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, CalendarPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { autoTagProductCities, copyPricesToNextYear, deletePrice, saveCity, saveContentBlock, savePrice, saveProduct, saveSupplier } from "@/app/actions/catalog";
import { BLOCK_KINDS, BLOCK_KIND_LABEL, type ContentBlock } from "@/lib/domain/program";
import { ActionDialog } from "@/components/action-dialog";
import { DataTable } from "@/components/data-table";
import { Field, NativeSelect } from "@/components/form-field";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  DAY_TYPES, DAY_TYPE_LABEL, PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABEL, REGIONS, REGION_LABEL, SEASONS, SEASON_LABEL, UNITS, UNIT_LABEL,
  priceFor, type Product, type ProductPrice, type Region, type Supplier,
} from "@/lib/domain/catalog";
import { fmtDate } from "@/lib/domain/dates";
import { money } from "@/lib/format";

// ---------------- Sản phẩm ----------------

export interface CityOpt {
  id: string;
  nameEn: string;
  nameVi: string;
  region?: Region;
  active: boolean;
}

export function ProductDialog({ p, suppliers, cities = [] }: { p?: Product; suppliers: Supplier[]; cities?: CityOpt[] }) {
  return (
    <ActionDialog
      trigger={p ? <Button variant="outline" size="sm"><Pencil /> Sửa</Button> : <Button size="sm"><Plus /> Thêm sản phẩm</Button>}
      title={p ? `Sửa: ${p.name}` : "Thêm sản phẩm / dịch vụ"}
      description={p ? undefined : "Tạo xong sẽ mở trang sản phẩm để nhập bảng giá."}
      action={saveProduct.bind(null, p?.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên *" htmlFor="name" error={e.name} className="sm:col-span-2">
            <Input id="name" name="name" defaultValue={p?.name} placeholder="Hà Nội – Sapa 1 chiều" />
          </Field>
          <Field label="Nhóm *" htmlFor="category" error={e.category}>
            <NativeSelect id="category" name="category" defaultValue={p?.category ?? ""}>
              <option value="" disabled>— Chọn —</option>
              {PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{PRODUCT_CATEGORY_LABEL[c]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Vùng" htmlFor="region">
            <NativeSelect id="region" name="region" defaultValue={p?.region ?? ""}>
              <option value="">—</option>
              {REGIONS.map((r) => <option key={r} value={r}>{REGION_LABEL[r]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Đơn vị tính *" htmlFor="unit" error={e.unit}>
            <NativeSelect id="unit" name="unit" defaultValue={p?.unit ?? ""}>
              <option value="" disabled>— Chọn —</option>
              {UNITS.map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Nhà cung cấp" htmlFor="supplierId" error={e.supplierId}>
            <NativeSelect id="supplierId" name="supplierId" defaultValue={p?.supplierId ?? ""}>
              <option value="">—</option>
              {suppliers.filter((s) => s.active || s.id === p?.supplierId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Loại xe / chỗ" htmlFor="vehicle">
            <Input id="vehicle" name="vehicle" defaultValue={p?.vehicle} placeholder="16 chỗ" />
          </Field>
          <Field label="Km" htmlFor="km" error={e.km}>
            <Input id="km" name="km" inputMode="numeric" defaultValue={p?.km} />
          </Field>
          {cities.length > 0 && (
            <fieldset className="grid gap-1.5 sm:col-span-2">
              <input type="hidden" name="cityForm" value="1" />
              <legend className="text-sm font-medium">Thành phố <span className="font-normal text-muted-foreground">(chọn nhiều; xe chuyển tuyến chọn cả điểm đi và điểm đến; để trống = dịch vụ chung / lọc theo vùng)</span></legend>
              <div className="max-h-48 space-y-2 overflow-y-auto rounded-md border p-2">
                {REGIONS.filter((r) => cities.some((c) => c.region === r)).map((r) => (
                  <div key={r}>
                    <div className="mb-1 text-xs font-medium text-muted-foreground">{REGION_LABEL[r]}</div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      {cities.filter((c) => c.region === r && (c.active || p?.cityIds?.includes(c.id))).map((c) => (
                        <label key={c.id} className="flex items-center gap-1.5 text-sm">
                          <input type="checkbox" name="cityIds" value={c.id} defaultChecked={p?.cityIds?.includes(c.id)} className="size-4" />
                          {c.nameEn}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>
          )}
          <Field label="Quy tắc / lưu ý nội bộ" htmlFor="ruleNote" className="sm:col-span-2">
            <Input id="ruleNote" name="ruleNote" defaultValue={p?.ruleNote} placeholder="Sapa chỉ đi xe ≤ 16 chỗ" />
          </Field>
          <Field label="Mô tả tiếng Anh (dùng cho chương trình gửi khách)" htmlFor="descriptionEn" className="sm:col-span-2">
            <Textarea id="descriptionEn" name="descriptionEn" rows={3} defaultValue={p?.descriptionEn} />
          </Field>
          <div className="flex items-center gap-2">
            <Checkbox id="active" name="active" defaultChecked={p?.active ?? true} />
            <Label htmlFor="active">Đang dùng</Label>
          </div>
        </>
      )}
    </ActionDialog>
  );
}

export function PriceDialog({ productId, price, defaultYear }: { productId: string; price?: ProductPrice; defaultYear: number }) {
  return (
    <ActionDialog
      trigger={price ? <Button variant="ghost" size="icon" aria-label="Sửa giá"><Pencil /></Button> : <Button size="sm"><Plus /> Thêm dòng giá</Button>}
      title={price ? "Sửa dòng giá" : "Thêm dòng giá"}
      description="Giá vốn (VND) theo thời kỳ. Nhiều dòng cùng khớp thì app lấy dòng cụ thể nhất: Tết > Cao điểm > Thường, rồi cuối tuần/ngày thường, rồi khoảng số khách."
      action={savePrice.bind(null, productId, price?.id)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Mùa" htmlFor="season">
            <NativeSelect id="season" name="season" defaultValue={price?.season ?? "NORMAL"}>
              {SEASONS.map((s) => <option key={s} value={s}>{SEASON_LABEL[s]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Áp dụng" htmlFor="dayType">
            <NativeSelect id="dayType" name="dayType" defaultValue={price?.dayType ?? "ALL"}>
              {DAY_TYPES.map((s) => <option key={s} value={s}>{DAY_TYPE_LABEL[s]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Từ ngày" htmlFor="validFrom" error={e.validFrom}>
            <Input id="validFrom" name="validFrom" type="date" defaultValue={price?.validFrom ?? `${defaultYear}-01-01`} />
          </Field>
          <Field label="Đến ngày" htmlFor="validTo" error={e.validTo}>
            <Input id="validTo" name="validTo" type="date" defaultValue={price?.validTo ?? `${defaultYear}-12-31`} />
          </Field>
          <Field label="Khách từ" htmlFor="minPax" error={e.minPax} hint="Để trống = không giới hạn">
            <Input id="minPax" name="minPax" inputMode="numeric" defaultValue={price?.minPax} />
          </Field>
          <Field label="Khách đến" htmlFor="maxPax" error={e.maxPax}>
            <Input id="maxPax" name="maxPax" inputMode="numeric" defaultValue={price?.maxPax} />
          </Field>
          <Field label="Giá vốn (VND) *" htmlFor="cost" error={e.cost} className="sm:col-span-2">
            <Input id="cost" name="cost" inputMode="numeric" defaultValue={price?.cost} className="text-right font-medium tabular-nums" />
          </Field>
          <Field label="Ghi chú" htmlFor="note" className="sm:col-span-2">
            <Input id="note" name="note" defaultValue={price?.note} placeholder="Giá net, đã gồm VAT…" />
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeletePriceButton({ productId, id }: { productId: string; id: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Xoá dòng giá"
      disabled={pending}
      onClick={() => {
        if (!confirm("Xoá dòng giá này?")) return;
        start(async () => {
          const r = await deletePrice(productId, id);
          if (r.error) toast.error(r.error);
          else toast.success("Đã xoá");
        });
      }}
    >
      <Trash2 />
    </Button>
  );
}

export function CopyYearButton({ from, productId, label }: { from: number; productId?: string; label?: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => {
        const v = prompt(`Sao chép giá năm ${from} sang ${from + 1}. Tăng bao nhiêu %? (vd: 5, hoặc 0 nếu giữ nguyên)`, "5");
        if (v === null) return;
        const pct = Number(v.replace(",", "."));
        if (!Number.isFinite(pct)) return toast.error("Nhập số %");
        start(async () => {
          const r = await copyPricesToNextYear(from, pct, productId);
          if ("error" in r && r.error) toast.error(r.error);
          else toast.success(`Đã tạo ${r.count} dòng giá năm ${from + 1}`);
        });
      }}
    >
      <CalendarPlus /> {label ?? `Chép giá ${from} → ${from + 1}`}
    </Button>
  );
}

// ---------------- Bảng sản phẩm ----------------

export interface ProductRow {
  id: string;
  name: string;
  vehicle?: string;
  category: string;
  region: string;
  /** Tên các thành phố đã gắn */
  cities: string;
  unit: string;
  supplier: string;
  current: number | null;
  prices: number;
  warn: string;
  active: string;
}

export function ProductsTable({ rows, suppliers }: { rows: ProductRow[]; suppliers: string[] }) {
  const columns: ColumnDef<ProductRow, unknown>[] = [
    {
      accessorKey: "name",
      header: "Sản phẩm",
      meta: { label: "Sản phẩm" },
      enableHiding: false,
      cell: ({ row }) => (
        <div className="min-w-56">
          <Link href={`/catalog/${row.original.id}`} className="font-medium hover:underline">{row.original.name}</Link>
          {row.original.vehicle && <span className="ml-1 text-xs text-muted-foreground">· {row.original.vehicle}</span>}
          {row.original.active === "no" && <ToneBadge t="gray" className="ml-2">Ngưng</ToneBadge>}
        </div>
      ),
    },
    { accessorKey: "category", header: "Nhóm", meta: { label: "Nhóm" }, cell: ({ getValue }) => PRODUCT_CATEGORY_LABEL[getValue() as keyof typeof PRODUCT_CATEGORY_LABEL] },
    { accessorKey: "region", header: "Vùng", meta: { label: "Vùng" }, cell: ({ getValue }) => REGION_LABEL[getValue() as keyof typeof REGION_LABEL] ?? "—" },
    { accessorKey: "cities", header: "Thành phố", meta: { label: "Thành phố" }, cell: ({ getValue }) => (getValue() as string) || <span className="text-muted-foreground">—</span> },
    { accessorKey: "supplier", header: "Nhà cung cấp", meta: { label: "Nhà cung cấp" } },
    { accessorKey: "unit", header: "Đơn vị", meta: { label: "Đơn vị" }, cell: ({ getValue }) => UNIT_LABEL[getValue() as keyof typeof UNIT_LABEL] },
    {
      accessorKey: "current",
      header: "Giá vốn hôm nay",
      meta: { label: "Giá hôm nay", align: "right" },
      cell: ({ row }) => (row.original.current === null ? <span className="text-muted-foreground">Chưa có</span> : <span className="tabular-nums">{money(row.original.current)}</span>),
    },
    { accessorKey: "prices", header: "Dòng giá", meta: { label: "Số dòng giá", align: "right" } },
    {
      accessorKey: "warn",
      header: "",
      meta: { label: "Cảnh báo" },
      cell: ({ getValue }) => (getValue() ? <span title={getValue() as string} className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle className="size-3.5" />{getValue() as string}</span> : null),
    },
    { accessorKey: "active", header: "Trạng thái", meta: { label: "Trạng thái" }, cell: () => null, enableHiding: true },
  ];
  return (
    <DataTable
      storageKey="catalog-products"
      columns={columns}
      data={rows}
      rowHref={(r) => `/catalog/${r.id}`}
      searchText={(r) => `${r.name} ${r.vehicle ?? ""} ${r.supplier} ${r.cities}`}
      searchPlaceholder="Tìm sản phẩm, NCC…"
      initialHidden={{ active: false, prices: false }}
      facets={[
        { columnId: "category", label: "Nhóm", options: PRODUCT_CATEGORIES.map((c) => ({ value: c, label: PRODUCT_CATEGORY_LABEL[c] })) },
        { columnId: "region", label: "Vùng", options: REGIONS.map((r) => ({ value: r, label: REGION_LABEL[r] })) },
        { columnId: "supplier", label: "NCC", options: suppliers.map((s) => ({ value: s, label: s })) },
        { columnId: "active", label: "Trạng thái", options: [{ value: "yes", label: "Đang dùng" }, { value: "no", label: "Ngưng" }] },
      ]}
    />
  );
}

// ---------------- Nhà cung cấp ----------------

export function SupplierDialog({ s }: { s?: Supplier }) {
  return (
    <ActionDialog
      trigger={s ? <Button variant="ghost" size="icon" aria-label={`Sửa ${s.name}`}><Pencil /></Button> : <Button size="sm"><Plus /> Thêm nhà cung cấp</Button>}
      title={s ? `Sửa: ${s.name}` : "Thêm nhà cung cấp"}
      action={saveSupplier.bind(null, s?.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên *" htmlFor="name" error={e.name} className="sm:col-span-2">
            <Input id="name" name="name" defaultValue={s?.name} />
          </Field>
          <Field label="Nhóm" htmlFor="category">
            <NativeSelect id="category" name="category" defaultValue={s?.category ?? ""}>
              <option value="">—</option>
              {PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{PRODUCT_CATEGORY_LABEL[c]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Vùng" htmlFor="region">
            <NativeSelect id="region" name="region" defaultValue={s?.region ?? ""}>
              <option value="">—</option>
              {REGIONS.map((r) => <option key={r} value={r}>{REGION_LABEL[r]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Người liên hệ" htmlFor="contactName"><Input id="contactName" name="contactName" defaultValue={s?.contactName} /></Field>
          <Field label="Điện thoại" htmlFor="phone"><Input id="phone" name="phone" defaultValue={s?.phone} /></Field>
          <Field label="Email" htmlFor="email" className="sm:col-span-2"><Input id="email" name="email" defaultValue={s?.email} /></Field>
          <Field label="Điều kiện thanh toán" htmlFor="paymentTerms" className="sm:col-span-2"><Input id="paymentTerms" name="paymentTerms" defaultValue={s?.paymentTerms} placeholder="Cọc 30%, còn lại trước 7 ngày" /></Field>
          <Field label="Tài khoản ngân hàng" htmlFor="bankInfo" className="sm:col-span-2"><Textarea id="bankInfo" name="bankInfo" rows={2} defaultValue={s?.bankInfo} /></Field>
          <Field label="Ghi chú" htmlFor="note" className="sm:col-span-2"><Textarea id="note" name="note" rows={2} defaultValue={s?.note} /></Field>
          <div className="flex items-center gap-2">
            <Checkbox id="active" name="active" defaultChecked={s?.active ?? true} />
            <Label htmlFor="active">Đang hợp tác</Label>
          </div>
        </>
      )}
    </ActionDialog>
  );
}

// ---------------- Tra giá ----------------

export function PriceLookup({ products, prices, suppliers, today }: { products: Product[]; prices: ProductPrice[]; suppliers: Supplier[]; today: string }) {
  const [date, setDate] = useState(today);
  const [pax, setPax] = useState("2");
  const [cat, setCat] = useState("");
  const [region, setRegion] = useState("");
  const [q, setQ] = useState("");
  const sup = new Map(suppliers.map((s) => [s.id, s.name]));
  const byProduct = useMemo(() => {
    const m = new Map<string, ProductPrice[]>();
    for (const p of prices) m.set(p.productId, [...(m.get(p.productId) ?? []), p]);
    return m;
  }, [prices]);
  const n = Number(pax) || undefined;
  const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").toLowerCase();
  const list = products
    .filter((p) => p.active && (!cat || p.category === cat) && (!region || p.region === region) && (!q || fold(`${p.name} ${p.vehicle ?? ""}`).includes(fold(q))))
    .map((p) => ({ p, price: priceFor(byProduct.get(p.id) ?? [], p.unit, date, n) }));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Ngày dùng dịch vụ" htmlFor="lk-date"><Input id="lk-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-8" /></Field>
        <Field label="Số khách" htmlFor="lk-pax"><Input id="lk-pax" inputMode="numeric" value={pax} onChange={(e) => setPax(e.target.value)} className="h-8 w-20" /></Field>
        <Field label="Nhóm" htmlFor="lk-cat">
          <NativeSelect id="lk-cat" value={cat} onChange={(e) => setCat(e.target.value)} className="h-8">
            <option value="">Tất cả</option>
            {PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{PRODUCT_CATEGORY_LABEL[c]}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Vùng" htmlFor="lk-region">
          <NativeSelect id="lk-region" value={region} onChange={(e) => setRegion(e.target.value)} className="h-8">
            <option value="">Tất cả</option>
            {REGIONS.map((r) => <option key={r} value={r}>{REGION_LABEL[r]}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Tìm" htmlFor="lk-q"><Input id="lk-q" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-56" placeholder="Tên sản phẩm…" /></Field>
      </div>
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr><th className="px-3 py-2 font-medium">Sản phẩm</th><th className="px-3 py-2 font-medium">NCC</th><th className="px-3 py-2 font-medium">Dòng giá áp dụng</th><th className="px-3 py-2 text-right font-medium">Giá vốn</th></tr>
          </thead>
          <tbody className="divide-y">
            {list.map(({ p, price }) => (
              <tr key={p.id}>
                <td className="px-3 py-2"><Link href={`/catalog/${p.id}`} className="font-medium hover:underline">{p.name}</Link>{p.vehicle && <span className="text-xs text-muted-foreground"> · {p.vehicle}</span>}</td>
                <td className="px-3 py-2 text-muted-foreground">{p.supplierId ? sup.get(p.supplierId) : "—"}</td>
                <td className="px-3 py-2 text-xs">
                  {price ? (
                    <>
                      {SEASON_LABEL[price.season]} · {DAY_TYPE_LABEL[price.dayType]}
                      {(price.minPax !== undefined || price.maxPax !== undefined) && <> · {price.minPax ?? 1}–{price.maxPax ?? "∞"} khách</>}
                      <span className="text-muted-foreground"> ({fmtDate(price.validFrom)} – {fmtDate(price.validTo)})</span>
                    </>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-300">Không có giá cho ngày này</span>
                  )}
                </td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{price ? <>{money(price.cost)} <span className="text-xs font-normal text-muted-foreground">/{UNIT_LABEL[p.unit]}</span></> : "—"}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">Không có sản phẩm phù hợp</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------- Thư viện nội dung chương trình ----------------

export function ContentBlockDialog({ b }: { b?: ContentBlock }) {
  return (
    <ActionDialog
      trigger={b ? <Button variant="ghost" size="icon" aria-label={`Sửa ${b.title}`}><Pencil /></Button> : <Button size="sm"><Plus /> Thêm đoạn nội dung</Button>}
      title={b ? `Sửa: ${b.title}` : "Thêm đoạn nội dung"}
      description="Đoạn tiếng Anh dùng lại trong chương trình gửi khách. Đánh dấu “Mặc định” để tự gắn vào báo giá mới."
      action={saveContentBlock.bind(null, b?.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-[1fr_8rem]"
    >
      {(e) => (
        <>
          <Field label="Phần" htmlFor="kind">
            <NativeSelect id="kind" name="kind" defaultValue={b?.kind ?? "INCLUDED"}>
              {BLOCK_KINDS.map((k) => <option key={k} value={k}>{BLOCK_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Thứ tự" htmlFor="sort"><Input id="sort" name="sort" inputMode="numeric" defaultValue={b?.sort ?? 100} /></Field>
          <Field label="Tiêu đề (tiếng Anh) *" htmlFor="title" error={e.title} className="sm:col-span-2"><Input id="title" name="title" defaultValue={b?.title} /></Field>
          <Field label="Nội dung (tiếng Anh) *" htmlFor="bodyEn" error={e.bodyEn} className="sm:col-span-2"><Textarea id="bodyEn" name="bodyEn" rows={5} defaultValue={b?.bodyEn} /></Field>
          <div className="flex items-center gap-2"><Checkbox id="isDefault" name="isDefault" defaultChecked={b?.isDefault ?? false} /><Label htmlFor="isDefault">Mặc định</Label></div>
          <div className="flex items-center gap-2"><Checkbox id="active" name="active" defaultChecked={b?.active ?? true} /><Label htmlFor="active">Đang dùng</Label></div>
        </>
      )}
    </ActionDialog>
  );
}

// ---------------- Thành phố ----------------

export function CityDialog({ c }: { c?: CityOpt & { code: string; aliases: string[]; sort: number } }) {
  return (
    <ActionDialog
      trigger={c ? <Button variant="ghost" size="icon" aria-label={`Sửa ${c.nameEn}`}><Pencil /></Button> : <Button size="sm"><Plus /> Thêm thành phố</Button>}
      title={c ? `Sửa: ${c.nameEn}` : "Thêm thành phố"}
      description="Tên tiếng Anh hiện cho khách (Overnight: …). Cách viết khác dùng để tự gắn sản phẩm theo tên và khớp chữ cũ."
      action={saveCity.bind(null, c?.id)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên tiếng Anh *" htmlFor="nameEn" error={e.nameEn}><Input id="nameEn" name="nameEn" defaultValue={c?.nameEn} placeholder="Ha Long Bay" /></Field>
          <Field label="Tên tiếng Việt *" htmlFor="nameVi" error={e.nameVi}><Input id="nameVi" name="nameVi" defaultValue={c?.nameVi} placeholder="Vịnh Hạ Long" /></Field>
          <Field label="Mã *" htmlFor="code" error={e.code}><Input id="code" name="code" defaultValue={c?.code} placeholder="HA_LONG" /></Field>
          <Field label="Vùng" htmlFor="region">
            <NativeSelect id="region" name="region" defaultValue={c?.region ?? ""}>
              <option value="">—</option>
              {REGIONS.map((r) => <option key={r} value={r}>{REGION_LABEL[r]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Cách viết khác / địa danh (cách nhau bằng dấu phẩy)" htmlFor="aliases" className="sm:col-span-2">
            <Textarea id="aliases" name="aliases" rows={2} defaultValue={c?.aliases.join(", ")} placeholder="Ha Long, Hạ Long, Halong" />
          </Field>
          <Field label="Thứ tự" htmlFor="sort" error={e.sort}><Input id="sort" name="sort" inputMode="numeric" defaultValue={c?.sort ?? ""} /></Field>
          <div className="flex items-center gap-2 self-end pb-2">
            <Checkbox id="city-active" name="active" defaultChecked={c?.active ?? true} />
            <Label htmlFor="city-active">Đang dùng</Label>
          </div>
        </>
      )}
    </ActionDialog>
  );
}

/** Tự gắn thành phố cho sản phẩm chưa gắn: xem trước số lượng + ví dụ, xác nhận rồi mới ghi (có nhật ký) */
export function AutoTagCitiesButton() {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await autoTagProductCities(false);
          if (r.error) return void toast.error(r.error);
          if (!r.matched) return void toast.info(`${r.untagged} sản phẩm chưa gắn thành phố — không nhận ra thành phố nào trong tên`);
          const ok = confirm(`Gắn thành phố cho ${r.matched} / ${r.untagged} sản phẩm chưa gắn (theo tên). Ví dụ:\n\n${r.samples?.join("\n")}\n\nSản phẩm đã gắn giữ nguyên. Tiếp tục?`);
          if (!ok) return;
          const a = await autoTagProductCities(true);
          if (a.error) toast.error(a.error);
          else toast.success(`Đã gắn thành phố cho ${a.applied} sản phẩm`);
        })
      }
    >
      {pending ? "Đang xử lý…" : "Tự gắn thành phố theo tên"}
    </Button>
  );
}
