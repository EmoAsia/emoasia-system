"use client";

import { useEffect, useState, useTransition } from "react";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, CalendarPlus, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { lookupPrices, type PriceLookupRow } from "@/app/actions/price-lookup";
import { autoTagProductCities, copyPricesToNextYear, deletePrice, saveCity, savePrice, saveProduct } from "@/app/actions/catalog";
import { ActionDialog } from "@/components/action-dialog";
import { DataTable } from "@/components/data-table";
import { Field, NativeSelect } from "@/components/form-field";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  DAY_TYPES, DAY_TYPE_LABEL, PAX_TYPES, PAX_TYPE_LABEL, PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABEL, REGIONS, REGION_LABEL, SEASONS, SEASON_LABEL, UNITS, UNIT_LABEL,
  priceFor, type Product, type ProductCategory, type ProductPrice, type Region, type Supplier,
} from "@/lib/domain/catalog";
import { OtherTabs, type TabNames } from "./rate-tables";
import { serviceBaseName } from "@/lib/domain/catalog-grid";
import { fmtDate } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

// ---------------- Dịch vụ / lựa chọn ----------------

export interface CityOpt {
  id: string;
  nameEn: string;
  nameVi: string;
  region?: Region;
  active: boolean;
}

export function ProductDialog({ p, suppliers, cities = [], optionCount = 1 }: { p?: Product; suppliers: Pick<Supplier, "id" | "name" | "active">[]; cities?: CityOpt[]; optionCount?: number }) {
  return (
    <ActionDialog
      trigger={p ? <Button variant="outline" size="sm"><Pencil /> Sửa</Button> : <Button size="sm"><Plus /> Thêm dịch vụ</Button>}
      title={p ? `Sửa: ${p.name}` : "Thêm dịch vụ"}
      info={p ? undefined : "Tạo xong sẽ mở trang dịch vụ để nhập bảng giá."}
      action={saveProduct.bind(null, p?.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên dịch vụ *" htmlFor="name" error={e.name} className="sm:col-span-2" info={optionCount > 1 ? `Tên dịch vụ, mã dịch vụ, nhóm, vùng, đơn vị, NCC và thành phố áp cho cả ${optionCount} lựa chọn. Tên đầy đủ = Tên dịch vụ — Nhãn lựa chọn.` : "Tên đầy đủ = Tên dịch vụ — Nhãn lựa chọn (vd Khách sạn ABC — Deluxe)."}>
            <Input id="name" name="name" defaultValue={p ? serviceBaseName(p.name, p.optionLabel) : undefined} placeholder="Hà Nội – Sapa 1 chiều" />
          </Field>
          <Field label="Mã dịch vụ" htmlFor="serviceCode" error={e.serviceCode} info="Gom các lựa chọn của cùng một dịch vụ (vd các loại xe của một tuyến, các hạng phòng của một khách sạn). Để trống: lấy theo dịch vụ cùng tên đã có, không có thì app tự gợi ý.">
            <Input id="serviceCode" name="serviceCode" defaultValue={p?.serviceCode} placeholder="Tự gợi ý" className="font-mono uppercase" />
          </Field>
          <Field label="Mã lựa chọn" htmlFor="code" error={e.code} info="Mã ổn định của dòng này, dùng khi import / xuất. Để trống: app tự đặt.">
            <Input id="code" name="code" defaultValue={p?.code} placeholder="Tự gợi ý" className="font-mono uppercase" />
          </Field>
          <Field label="Nhãn lựa chọn" htmlFor="optionLabel">
            <Input id="optionLabel" name="optionLabel" defaultValue={p?.optionLabel} placeholder="16 chỗ · Deluxe Double · 2N1Đ" />
          </Field>
          <Field label="Tên tiếng Anh" htmlFor="nameEn">
            <Input id="nameEn" name="nameEn" defaultValue={p?.nameEn} placeholder="Hanoi – Sapa transfer" />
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
          <Field label="Thuộc NCC" htmlFor="supplierId" error={e.supplierId} info="Chỉ chọn khi đây là dịch vụ riêng của một NCC (hạng phòng khách sạn, cabin du thuyền, set menu…) — bắt buộc với khách sạn / du thuyền. Dịch vụ chung (xe, guide, vé…) để trống và gắn các NCC cung cấp ở trang dịch vụ.">
            <NativeSelect id="supplierId" name="supplierId" defaultValue={p?.supplierId ?? ""}>
              <option value="">—</option>
              {suppliers.filter((s) => s.active || s.id === p?.supplierId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Loại xe / chỗ" htmlFor="vehicle">
            <Input id="vehicle" name="vehicle" defaultValue={p?.vehicle} placeholder="16 chỗ" />
          </Field>
          <Field label="Số chỗ xe" htmlFor="vehicleSeats" error={e.vehicleSeats}>
            <Input id="vehicleSeats" name="vehicleSeats" inputMode="numeric" defaultValue={p?.vehicleSeats} />
          </Field>
          <Field label="Km" htmlFor="km" error={e.km}>
            <Input id="km" name="km" inputMode="numeric" defaultValue={p?.km} />
          </Field>
          <Field label="Thứ tự ở bảng tính giá" htmlFor="quoteSort" error={e.quoteSort} info="Số nhỏ đứng trước. Để trống: không hiện sẵn ở bảng tính giá, sales gõ tìm mới ra. Áp cho cả dịch vụ.">
            <Input id="quoteSort" name="quoteSort" inputMode="numeric" defaultValue={p?.quoteSort} placeholder="Trống = chỉ hiện khi tìm" />
          </Field>
          <Field label="Số khách / 1 đơn vị giá" htmlFor="perPax" error={e.perPax} info="Dịch vụ tính theo chiếc, vd thuyền 2 khách / chiếc: giá nhập là giá 1 chiếc, số lượng = số khách ÷ 2 làm tròn lên. Để trống: tính theo đơn vị như thường.">
            <Input id="perPax" name="perPax" inputMode="numeric" defaultValue={p?.perPax} />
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
          <Field label="Mô tả tiếng Anh" htmlFor="descriptionEn" className="sm:col-span-2">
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

export function PriceDialog({
  productId, price, defaultYear, supplier, contracts = [], allowUsd, trigger,
}: {
  productId: string;
  price?: ProductPrice;
  defaultYear: number;
  /** Dòng giá riêng của NCC này (D22); không có = giá chuẩn */
  supplier?: { id: string; name: string };
  contracts?: { id: string; code: string }[];
  /** Cho ghi USD (giá NCC / dịch vụ thuộc NCC) */
  allowUsd?: boolean;
  trigger?: React.ReactNode;
}) {
  return (
    <ActionDialog
      trigger={trigger ?? (price ? <Button variant="ghost" size="icon" aria-label="Sửa giá"><Pencil /></Button> : <Button size="sm"><Plus /> Thêm dòng giá</Button>)}
      title={`${price ? "Sửa dòng giá" : "Thêm dòng giá"}${supplier ? ` · ${supplier.name}` : ""}`}
      info="Giá vốn theo thời kỳ. Nhiều dòng cùng khớp thì app lấy dòng cụ thể nhất: Tết > Cao điểm > Thường, rồi cuối tuần/ngày thường, rồi khoảng số khách."
      action={savePrice.bind(null, productId, price?.id)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <input type="hidden" name="supplierId" value={supplier?.id ?? ""} />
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
          <Field label="Khách từ" htmlFor="minPax" error={e.minPax} info="Để trống = không giới hạn">
            <Input id="minPax" name="minPax" inputMode="numeric" defaultValue={price?.minPax} />
          </Field>
          <Field label="Khách đến" htmlFor="maxPax" error={e.maxPax}>
            <Input id="maxPax" name="maxPax" inputMode="numeric" defaultValue={price?.maxPax} />
          </Field>
          <Field label="Giá vốn *" htmlFor="cost" error={e.cost}>
            <Input id="cost" name="cost" inputMode="decimal" defaultValue={price?.cost} className="text-right font-medium tabular-nums" />
          </Field>
          <Field label="Tiền tệ" htmlFor="currency" error={e.currency}>
            <NativeSelect id="currency" name="currency" defaultValue={price?.currency ?? "VND"}>
              <option value="VND">VND</option>
              {(allowUsd || price?.currency === "USD") && <option value="USD">USD</option>}
            </NativeSelect>
          </Field>
          <Field label="Loại khách" htmlFor="paxType">
            <NativeSelect id="paxType" name="paxType" defaultValue={price?.paxType ?? "ALL"}>
              {PAX_TYPES.map((t) => <option key={t} value={t}>{PAX_TYPE_LABEL[t]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="VAT" htmlFor="vatIncluded">
            <NativeSelect id="vatIncluded" name="vatIncluded" defaultValue={price?.vatIncluded === true ? "yes" : price?.vatIncluded === false ? "no" : ""}>
              <option value="">— Chưa rõ —</option>
              <option value="yes">Đã gồm VAT</option>
              <option value="no">Chưa gồm VAT</option>
            </NativeSelect>
          </Field>
          {contracts.length > 0 && (
            <Field label="Theo hợp đồng" htmlFor="contractId" className="sm:col-span-2">
              <NativeSelect id="contractId" name="contractId" defaultValue={price?.contractId ?? ""}>
                <option value="">—</option>
                {contracts.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
              </NativeSelect>
            </Field>
          )}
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

// ---------------- Bảng dịch vụ (mỗi dòng 1 dịch vụ, bấm để mở các lựa chọn × giá) ----------------

export interface ServiceRow {
  /** Lựa chọn mở khi bấm vào dòng */
  id: string;
  name: string;
  category: string;
  region: string;
  /** Tên các thành phố đã gắn */
  cities: string;
  unit: string;
  supplier: string;
  /** Số lựa chọn đang dùng / đã ngưng */
  options: number;
  off: number;
  /** Nhãn các lựa chọn (hiện dưới tên + để tìm) */
  labels: string;
  /** Giá thấp nhất hôm nay, đổi ra VND (để sắp xếp) */
  current: number | null;
  priceText: string;
  /** Số lựa chọn chưa có giá hôm nay */
  noPrice: number;
  warn: string;
  active: string;
  /** Dịch vụ xe tự tính từ biểu giá nhà xe */
  auto?: boolean;
}

/** Tab Tour ghép / Vé / Guide & khác: mỗi dịch vụ một dòng. `one` = tab chỉ có một nhóm (ẩn cột Nhóm) */
export function ServicesTable({ packed, suppliers, tab, one, others, initialQ, supplierGap }: { packed: PackedRows<ServiceRow>; suppliers: string[]; tab: string; one?: boolean; others: TabNames[]; initialQ?: string; /** Hiện "Chưa gắn" khi trống NCC */ supplierGap?: boolean }) {
  const rows = unpackRows(packed);
  const columns: ColumnDef<ServiceRow, unknown>[] = [
    {
      accessorKey: "name",
      header: "Dịch vụ",
      meta: { label: "Dịch vụ" },
      enableHiding: false,
      cell: ({ row }) => (
        <div className="max-w-md min-w-56">
          <Link href={`/catalog/${row.original.id}`} className="font-medium hover:underline">{row.original.name}</Link>
          {row.original.active === "no" && <ToneBadge t="gray" className="ml-2">Ngưng</ToneBadge>}
          {row.original.auto && <ToneBadge t="blue" className="ml-2">Tự tính từ biểu giá xe</ToneBadge>}
          {row.original.labels && <div className="truncate text-xs text-muted-foreground" title={row.original.labels}>{row.original.labels}</div>}
        </div>
      ),
    },
    {
      accessorKey: "options",
      header: "Lựa chọn",
      meta: { label: "Số lựa chọn", align: "right" },
      cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{row.original.options}{row.original.off > 0 && <span className="text-xs text-muted-foreground"> · {row.original.off} ngưng</span>}</span>,
    },
    { accessorKey: "category", header: "Nhóm", meta: { label: "Nhóm" }, cell: ({ getValue }) => PRODUCT_CATEGORY_LABEL[getValue() as keyof typeof PRODUCT_CATEGORY_LABEL] },
    { accessorKey: "region", header: "Vùng", meta: { label: "Vùng" }, cell: ({ getValue }) => REGION_LABEL[getValue() as keyof typeof REGION_LABEL] ?? "—" },
    { accessorKey: "cities", header: "Thành phố", meta: { label: "Thành phố" }, cell: ({ getValue }) => (getValue() as string) || <span className="text-muted-foreground">—</span> },
    { accessorKey: "supplier", header: "Nhà cung cấp", meta: { label: "Nhà cung cấp" }, cell: ({ getValue }) => (getValue() as string) || (supplierGap ? <span className="text-amber-700 dark:text-amber-300">Chưa gắn</span> : <span className="text-muted-foreground">—</span>) },
    { accessorKey: "unit", header: "Đơn vị", meta: { label: "Đơn vị" }, cell: ({ getValue }) => UNIT_LABEL[getValue() as keyof typeof UNIT_LABEL] },
    {
      accessorKey: "current",
      header: "Giá vốn hôm nay",
      meta: { label: "Giá hôm nay", align: "right" },
      cell: ({ row: { original: r } }) => (
        <div className="whitespace-nowrap">
          {r.priceText ? <span className="tabular-nums">{r.priceText}</span> : <span className="text-muted-foreground">Chưa có</span>}
          {r.priceText && r.noPrice > 0 && <div className="text-xs text-amber-700 dark:text-amber-300">{r.noPrice} lựa chọn chưa có giá</div>}
        </div>
      ),
    },
    {
      accessorKey: "warn",
      header: "",
      meta: { label: "Cần rà" },
      cell: ({ getValue }) => (getValue() ? <span title={getValue() as string} className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle className="size-3.5" />{getValue() as string}</span> : null),
    },
    { accessorKey: "active", header: "Trạng thái", meta: { label: "Trạng thái" }, cell: () => null, enableHiding: true },
  ];
  return (
    <DataTable
      storageKey={`catalog-${tab}`}
      initialQuery={initialQ}
      searchNote={(q) => <OtherTabs q={q} others={others} />}
      columns={columns}
      data={rows}
      rowHref={(r) => `/catalog/${r.id}`}
      searchText={(r) => `${r.name} ${r.labels} ${r.supplier} ${r.cities} ${r.warn}`}
      searchPlaceholder="Tìm dịch vụ, lựa chọn, NCC…"
      initialHidden={{ active: false, ...(one ? { category: false } : {}) }}
      facets={[
        ...(one ? [] : [{ columnId: "category", label: "Nhóm", options: [...new Set(rows.map((r) => r.category))].map((c) => ({ value: c as string, label: PRODUCT_CATEGORY_LABEL[c as ProductCategory] })) }]),
        { columnId: "region", label: "Vùng", options: REGIONS.map((r) => ({ value: r, label: REGION_LABEL[r] })) },
        { columnId: "supplier", label: "NCC", options: suppliers.map((s) => ({ value: s, label: s })) },
        { columnId: "active", label: "Trạng thái", options: [{ value: "yes", label: "Đang dùng" }, { value: "no", label: "Ngưng" }] },
      ]}
    />
  );
}

// ---------------- Nhà cung cấp ----------------

export function PriceLookupDialog(props: Parameters<typeof PriceLookup>[0]) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant="outline" size="sm"><Search /> Tra giá theo ngày</Button></DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Tra giá theo ngày</DialogTitle>
          <DialogDescription className="sr-only">Giá vốn áp dụng của từng lựa chọn theo ngày dùng dịch vụ và số khách</DialogDescription>
        </DialogHeader>
        <PriceLookup {...props} />
      </DialogContent>
    </Dialog>
  );
}

export function PriceLookup({ today }: { today: string }) {
  const [date, setDate] = useState(today);
  const [pax, setPax] = useState("2");
  const [cat, setCat] = useState("");
  const [region, setRegion] = useState("");
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ rows: PriceLookupRow[]; total: number } | null>(null);
  const [loading, start] = useTransition();
  // Tra ở server (danh mục hàng chục nghìn dòng giá không gửi xuống trình duyệt); gõ xong 300ms mới tra
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let stale = false;
    const t = setTimeout(() => start(async () => {
      const r = await lookupPrices({ date, pax: Number(pax) || undefined, category: (cat || undefined) as ProductCategory | undefined, region: (region || undefined) as Region | undefined, q: q || undefined });
      if (stale) return;
      if ("error" in r) toast.error(r.error);
      else setRes(r);
    }), 300);
    return () => { stale = true; clearTimeout(t); };
  }, [date, pax, cat, region, q]);
  const list = res?.rows ?? [];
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
        <Field label="Tìm" htmlFor="lk-q"><Input id="lk-q" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-56" placeholder="Tên dịch vụ, lựa chọn…" /></Field>
      </div>
      <div className={cn("overflow-hidden rounded-lg border transition-opacity", loading && "opacity-60")} aria-busy={loading}>
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr><th className="px-3 py-2 font-medium">Dịch vụ — lựa chọn</th><th className="px-3 py-2 font-medium">NCC</th><th className="px-3 py-2 font-medium">Dòng giá áp dụng</th><th className="px-3 py-2 text-right font-medium">Giá vốn</th></tr>
          </thead>
          <tbody className="divide-y">
            {list.map(({ price, ...p }) => (
              <tr key={p.id}>
                <td className="px-3 py-2"><Link href={`/catalog/${p.id}`} className="font-medium hover:underline">{p.name}</Link>{p.vehicle && <span className="text-xs text-muted-foreground"> · {p.vehicle}</span>}</td>
                <td className="px-3 py-2 text-muted-foreground">{p.supplier ?? "—"}</td>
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
                <td className="px-3 py-2 text-right font-medium tabular-nums">{price ? <>{money(price.cost)}{price.currency === "USD" ? " USD" : ""} <span className="text-xs font-normal text-muted-foreground">/{UNIT_LABEL[p.unit]}</span></> : "—"}</td>
              </tr>
            ))}
            {res && list.length === 0 && <tr><td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">Không có dịch vụ phù hợp</td></tr>}
            {!res && <tr><td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">Đang tra…</td></tr>}
          </tbody>
        </table>
      </div>
      {res && res.total > list.length && <p className="text-xs text-muted-foreground">Hiện {list.length} / {res.total} lựa chọn — gõ tên hoặc chọn nhóm / vùng để thu hẹp.</p>}
    </div>
  );
}

// ---------------- Thành phố ----------------

export function CityDialog({ c }: { c?: CityOpt & { code: string; aliases: string[]; sort: number } }) {
  return (
    <ActionDialog
      trigger={c ? <Button variant="ghost" size="icon" aria-label={`Sửa ${c.nameEn}`}><Pencil /></Button> : <Button size="sm"><Plus /> Thêm thành phố</Button>}
      title={c ? `Sửa: ${c.nameEn}` : "Thêm thành phố"}
      info="Tên tiếng Anh hiện cho khách (Overnight: …). Cách viết khác dùng để tự gắn dịch vụ theo tên và khớp chữ cũ."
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
          <Field label="Tên khác" htmlFor="aliases" className="sm:col-span-2">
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
          if (!r.matched) return void toast.info(`${r.untagged} lựa chọn chưa gắn thành phố — không nhận ra thành phố nào trong tên`);
          const ok = confirm(`Gắn thành phố cho ${r.matched} / ${r.untagged} lựa chọn chưa gắn (theo tên). Ví dụ:\n\n${r.samples?.join("\n")}\n\nLựa chọn đã gắn giữ nguyên. Tiếp tục?`);
          if (!ok) return;
          const a = await autoTagProductCities(true);
          if (a.error) toast.error(a.error);
          else toast.success(`Đã gắn thành phố cho ${a.applied} lựa chọn`);
        })
      }
    >
      {pending ? "Đang xử lý…" : "Tự gắn thành phố theo tên"}
    </Button>
  );
}
