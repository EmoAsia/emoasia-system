"use client";

import { useEffect, useState, useTransition } from "react";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, CalendarPlus, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { lookupPrices, type PriceLookupRow } from "@/app/actions/price-lookup";
import { autoTagProductCities, copyPricesToNextYear, deletePrice, extendExpiringPrices, fixCabinPricing, saveCity, savePrice, saveProduct } from "@/app/actions/catalog";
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

/** Sửa thông tin dịch vụ (giá sửa ở bảng giá). Hạng phòng / cabin: tên = hạng phòng, NCC và thành phố theo hồ sơ NCC. */
export function ProductDialog({ p, suppliers, cities = [] }: { p: Product; suppliers: Pick<Supplier, "id" | "name" | "active">[]; cities?: CityOpt[] }) {
  const room = p.category === "HOTEL" || p.category === "CRUISE";
  const base = serviceBaseName(p.name, p.optionLabel);
  return (
    <ActionDialog trigger={<Button variant="outline" size="sm"><Pencil /> Sửa</Button>} title={`Sửa: ${p.name}`} action={saveProduct.bind(null, p.id)} className="sm:max-w-2xl" formClassName="sm:grid-cols-2">
      {(e) => (
        <>
          {room ? (
            <>
              <input type="hidden" name="name" value={base} />
              <input type="hidden" name="category" value={p.category} />
              <input type="hidden" name="unit" value={p.unit} />
              <input type="hidden" name="region" value={p.region ?? ""} />
              <input type="hidden" name="supplierId" value={p.supplierId ?? ""} />
              <Field label={p.category === "CRUISE" ? "Loại cabin *" : "Hạng phòng *"} htmlFor="optionLabel" error={e.optionLabel} className="sm:col-span-2"><Input id="optionLabel" name="optionLabel" defaultValue={p.optionLabel ?? ""} /></Field>
              {p.category === "CRUISE" && p.unit === "PAX" && (
                <Field label="Giá tính theo" htmlFor="perPax" error={e.perPax} className="sm:col-span-2" info="Giá hợp đồng ghi “/ khách” hay “/ cabin”? Theo cabin: số cabin = số khách ÷ số khách mỗi cabin, làm tròn lên.">
                  <NativeSelect id="perPax" name="perPax" defaultValue={p.perPax && p.perPax > 1 ? String(p.perPax) : ""}>
                    <option value="">Khách</option>
                    {[...new Set([2, 3, 4, ...(p.perPax && p.perPax > 1 ? [p.perPax] : [])])].map((n) => <option key={n} value={n}>Cabin {n} khách</option>)}
                  </NativeSelect>
                </Field>
              )}
            </>
          ) : (
            <>
              <Field label="Tên dịch vụ *" htmlFor="name" error={e.name} className="sm:col-span-2"><Input id="name" name="name" defaultValue={p.name} /></Field>
              <Field label="Loại" htmlFor="category" error={e.category}>
                <NativeSelect id="category" name="category" defaultValue={p.category}>{PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{PRODUCT_CATEGORY_LABEL[c]}</option>)}</NativeSelect>
              </Field>
              <Field label="Vùng" htmlFor="region">
                <NativeSelect id="region" name="region" defaultValue={p.region ?? ""}><option value="">Mọi vùng</option>{REGIONS.map((r) => <option key={r} value={r}>{REGION_LABEL[r]}</option>)}</NativeSelect>
              </Field>
              <Field label="Đơn vị tính" htmlFor="unit" error={e.unit}>
                <NativeSelect id="unit" name="unit" defaultValue={p.unit}>{UNITS.map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}</NativeSelect>
              </Field>
              <Field label="Số khách / 1 đơn vị giá" htmlFor="perPax" error={e.perPax} info="Dịch vụ tính theo chiếc, vd thuyền 2 khách / chiếc: giá nhập là giá 1 chiếc, số lượng = số khách ÷ 2 làm tròn lên. Để trống: tính theo đơn vị như thường.">
                <Input id="perPax" name="perPax" inputMode="numeric" defaultValue={p.perPax} />
              </Field>
              <Field label="Riêng của một NCC" htmlFor="supplierId" error={e.supplierId} info="Chỉ chọn khi dịch vụ chỉ do một NCC bán (vd set menu của nhà hàng). Dịch vụ nhiều NCC cùng bán thì để trống, gắn NCC ở thẻ Nhà cung cấp bên dưới.">
                <NativeSelect id="supplierId" name="supplierId" defaultValue={p.supplierId ?? ""}><option value="">—</option>{suppliers.filter((s) => s.active || s.id === p.supplierId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</NativeSelect>
              </Field>
              <Field label="Thứ tự ở bảng tính giá" htmlFor="quoteSort" error={e.quoteSort} info="Số nhỏ đứng trước. Để trống: không hiện sẵn ở bảng tính giá, gõ tìm mới ra.">
                <Input id="quoteSort" name="quoteSort" inputMode="numeric" defaultValue={p.quoteSort} placeholder="Trống = chỉ hiện khi tìm" />
              </Field>
              {cities.length > 0 && (
                <fieldset className="grid gap-1.5 sm:col-span-2">
                  <input type="hidden" name="cityForm" value="1" />
                  <legend className="text-sm font-medium">Thành phố</legend>
                  <div className="flex max-h-32 flex-wrap gap-x-3 gap-y-1 overflow-y-auto rounded-md border p-2">
                    {cities.filter((c) => c.active || p.cityIds?.includes(c.id)).map((c) => (
                      <label key={c.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="cityIds" value={c.id} defaultChecked={p.cityIds?.includes(c.id)} className="size-4" />{c.nameEn}</label>
                    ))}
                  </div>
                </fieldset>
              )}
            </>
          )}
          <Field label="Tên tiếng Anh" htmlFor="nameEn" className="sm:col-span-2"><Input id="nameEn" name="nameEn" defaultValue={p.nameEn} /></Field>
          <Field label="Quy tắc / lưu ý nội bộ" htmlFor="ruleNote" className="sm:col-span-2"><Input id="ruleNote" name="ruleNote" defaultValue={p.ruleNote} /></Field>
          <Field label="Mô tả tiếng Anh" htmlFor="descriptionEn" className="sm:col-span-2"><Textarea id="descriptionEn" name="descriptionEn" rows={3} defaultValue={p.descriptionEn} /></Field>
          <div className="flex items-center gap-2"><Checkbox id="active" name="active" defaultChecked={p.active} /><Label htmlFor="active">Đang dùng</Label></div>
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

/** Cabin có giá theo cabin nhưng đang nhân theo số khách */
export function CabinPricingAlert({ count, manage }: { count: number; manage: boolean }) {
  const [pending, start] = useTransition();
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900">
      <span><b>{count.toLocaleString("vi-VN")} loại cabin</b> có giá ghi “/ cabin” nhưng đang tính theo khách — báo giá đoàn 2 khách bị tính vốn gấp đôi.</span>
      {manage && (
        <Button
          size="sm" variant="outline" disabled={pending}
          onClick={() => {
            if (!confirm(`Chuyển ${count} loại cabin sang “1 giá / cabin 2 khách”? Báo giá mới sẽ tính số cabin = số khách ÷ 2 (làm tròn lên); dòng cabin này trong tour mẫu cũng đổi theo. Báo giá đã soạn giữ nguyên tới khi cập nhật giá danh mục.`)) return;
            start(async () => {
              const r = await fixCabinPricing();
              if (r.error) return void toast.error(r.error);
              toast.success(`Đã chuyển ${r.count} loại cabin${r.tourLines ? ` · ${r.tourLines} dòng tour mẫu` : ""}`);
            });
          }}
        >
          Tính theo cabin
        </Button>
      )}
    </div>
  );
}

/** Cảnh báo dịch vụ sắp hết giá của tab đang mở + chép giá sang kỳ sau */
export function PriceExpiryAlert({ cats, what, services, last, manage }: { cats: string[]; what: string; services: number; last: string; manage: boolean }) {
  const [pending, start] = useTransition();
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <span><b>{services.toLocaleString("vi-VN")} {what}</b> hết hoặc sắp hết giá (sớm nhất sau {last}) — báo giá cho ngày chưa có giá sẽ trống giá vốn.</span>
      {manage && (
        <Button
          size="sm" variant="outline" disabled={pending}
          onClick={() => {
            const v = prompt(`Chép giá của ${services} ${what} sang kỳ sau (thêm 1 năm). Tăng bao nhiêu %? Giá chép được ghi chú "Tạm chép từ kỳ trước" để sửa lại khi có giá mới. Giá Tết không chép vì ngày Tết đổi theo năm.`, "0");
            if (v === null) return;
            const pct = Number(v.replace(",", "."));
            if (v.trim() === "" || !Number.isFinite(pct)) return void toast.error("Nhập số %");
            start(async () => {
              const r = await extendExpiringPrices(cats, pct);
              if (r.error) return void toast.error(r.error);
              toast.success(`Đã chép ${r.count} dòng giá cho ${r.services} ${what}${r.tet ? ` · ${r.tet} dòng giá Tết cần nhập tay` : ""}`);
            });
          }}
        >
          <CalendarPlus /> Chép giá sang kỳ sau
        </Button>
      )}
    </div>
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

// ---------------- Nhà cung cấp ----------------

export function PriceLookupDialog(props: Parameters<typeof PriceLookup>[0]) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant="outline" size="sm"><Search /> Tra giá theo ngày</Button></DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Tra giá theo ngày</DialogTitle>
          <DialogDescription className="sr-only">Giá vốn áp dụng của từng dịch vụ theo ngày dùng dịch vụ và số khách</DialogDescription>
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
        <Field label="Tìm" htmlFor="lk-q"><Input id="lk-q" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-56" placeholder="Tên dịch vụ…" /></Field>
      </div>
      <div className={cn("overflow-hidden rounded-lg border transition-opacity", loading && "opacity-60")} aria-busy={loading}>
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr><th className="px-3 py-2 font-medium">Dịch vụ</th><th className="px-3 py-2 font-medium">NCC</th><th className="px-3 py-2 font-medium">Dòng giá áp dụng</th><th className="px-3 py-2 text-right font-medium">Giá vốn</th></tr>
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
      {res && res.total > list.length && <p className="text-xs text-muted-foreground">Hiện {list.length} / {res.total} dịch vụ — gõ tên hoặc chọn nhóm / vùng để thu hẹp.</p>}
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
          if (!r.matched) return void toast.info(`${r.untagged} dịch vụ chưa gắn thành phố — không nhận ra thành phố nào trong tên`);
          const ok = confirm(`Gắn thành phố cho ${r.matched} / ${r.untagged} dịch vụ chưa gắn (theo tên). Ví dụ:\n\n${r.samples?.join("\n")}\n\nDịch vụ đã gắn giữ nguyên. Tiếp tục?`);
          if (!ok) return;
          const a = await autoTagProductCities(true);
          if (a.error) toast.error(a.error);
          else toast.success(`Đã gắn thành phố cho ${a.applied} dịch vụ`);
        })
      }
    >
      {pending ? "Đang xử lý…" : "Tự gắn thành phố theo tên"}
    </Button>
  );
}
