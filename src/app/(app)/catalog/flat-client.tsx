"use client";

import Link from "next/link";
import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus } from "lucide-react";
import { createService } from "@/app/actions/catalog";
import { ActionDialog } from "@/components/action-dialog";
import { DataTable } from "@/components/data-table";
import { Field, NativeSelect } from "@/components/form-field";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumField } from "@/components/num-cell";
import { YearPriceCell } from "@/components/year-price";
import { PRODUCT_CATEGORY_LABEL, REGIONS, REGION_LABEL, type ProductCategory, type Region } from "@/lib/domain/catalog";
import { showNum } from "@/lib/num-text";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import { cn } from "@/lib/utils";
import { OtherTabs, type TabNames } from "./rate-tables";

export interface FlatRow {
  id: string;
  name: string;
  category: string;
  region: string;
  /** "Khách" · "2 khách / chiếc" · "Cả đoàn" */
  per: string;
  supplier: string;
  /** Giá Thường của năm đang xem; null = năm đó chưa có */
  cost: number | null;
  currency: "VND" | "USD";
  /** Giá báo giá đang tạm lấy khi năm này chưa có giá */
  old: number | null;
  /** Khoảng ngày của giá đang hiện, hoặc vì sao chưa có */
  period: string;
  /** Các mức khác trong năm: cao điểm, Tết, cuối tuần, theo số khách */
  extra: string;
  /** Giá theo số khách: sửa ở trang dịch vụ */
  byPax: boolean;
  /** Phụ phí xe: giá sinh từ biểu giá nhà xe */
  auto: boolean;
  /** Chưa nhập đủ giá tới hết năm của danh sách cần rà */
  short: boolean;
  clash: boolean;
  active: string;
}

const dong = (n: number, c: "VND" | "USD") => `${showNum(n, c)}${c === "USD" ? " USD" : ""}`;

/** Tab Tour ghép / Vé / Guide & khác: mỗi dịch vụ một dòng, sửa giá của năm đang xem ngay trên bảng */
export function FlatServices({ packed, tab, cats, year, shortYear, edit, others, initialQ, add }: {
  packed: PackedRows<FlatRow>;
  tab: string;
  cats: ProductCategory[];
  year: number;
  shortYear: number;
  edit: boolean;
  others: TabNames[];
  initialQ?: string;
  add?: React.ReactNode;
}) {
  const rows = unpackRows(packed);
  const one = cats.length === 1;
  const priceOf = (r: FlatRow) => (
    <div>
      {r.byPax ? <span className="text-sm">{r.extra}</span>
        : edit && !r.auto ? <YearPriceCell key={`${r.id}:${year}:${r.cost}`} productId={r.id} year={year} cost={r.cost} currency={r.currency} old={r.old} label={r.name} />
        : <span className="whitespace-nowrap tabular-nums">{r.cost !== null ? dong(r.cost, r.currency) : r.old !== null ? <span className="text-muted-foreground">{dong(r.old, r.currency)}</span> : "—"}</span>}
      {!r.byPax && r.extra && <div className="mt-0.5 text-xs text-muted-foreground">{r.extra}</div>}
    </div>
  );
  const periodOf = (r: FlatRow) => (
    <span className={cn("text-xs", r.cost === null && !r.byPax ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>
      {r.period}{r.clash && <ToneBadge t="amber" className="ml-2">Trùng giá</ToneBadge>}
    </span>
  );
  const nameOf = (r: FlatRow) => <><Link href={`/catalog/${r.id}`} className="font-medium hover:underline">{r.name}</Link>{r.active === "no" && <ToneBadge t="gray" className="ml-2">Ngưng</ToneBadge>}</>;
  const columns: ColumnDef<FlatRow, unknown>[] = [
    { accessorKey: "name", header: "Dịch vụ", meta: { label: "Dịch vụ" }, enableHiding: false, cell: ({ row: { original: r } }) => <div className="max-w-lg min-w-56">{nameOf(r)}</div> },
    ...(one ? [] : [{ accessorKey: "category", header: "Loại", meta: { label: "Loại" }, cell: ({ getValue }) => PRODUCT_CATEGORY_LABEL[getValue() as ProductCategory] } satisfies ColumnDef<FlatRow, unknown>]),
    { accessorKey: "region", header: "Vùng", meta: { label: "Vùng" }, cell: ({ getValue }) => REGION_LABEL[getValue() as Region] ?? "—" },
    { accessorKey: "per", header: "Tính theo", meta: { label: "Tính theo" } },
    { accessorKey: "supplier", header: "Nhà cung cấp", meta: { label: "Nhà cung cấp" }, cell: ({ getValue }) => (getValue() as string) || <span className="text-muted-foreground">Chưa gắn</span> },
    { id: "cost", accessorFn: (r) => r.cost ?? r.old ?? -1, header: `Giá ${year}`, meta: { label: "Giá vốn", align: "right" }, cell: ({ row: { original: r } }) => priceOf(r) },
    { accessorKey: "period", header: "Kỳ giá", meta: { label: "Kỳ giá" }, cell: ({ row: { original: r } }) => periodOf(r) },
    { accessorKey: "active", header: "Trạng thái", meta: { label: "Trạng thái" }, cell: () => null },
  ];
  const sups = [...new Set(rows.map((r) => r.supplier).filter(Boolean))].sort();
  const live = rows.filter((r) => r.active === "yes");
  return (
    <DataTable
      storageKey={`catalog-flat-${tab}`} columns={columns} data={rows} toolbar={add ? <span key="add">{add}</span> : undefined} initialQuery={initialQ} searchNote={(q) => <OtherTabs q={q} others={others} />}
      searchText={(r) => `${r.name} ${r.supplier}`} searchPlaceholder="Tìm dịch vụ, NCC…" initialHidden={{ active: false }}
      quickFilters={[
        { key: "short", label: `Chưa đủ giá ${shortYear}`, test: (r) => r.short && r.active === "yes" },
        { key: "clash", label: "Trùng giá", test: (r) => r.clash },
      ]}
      todo={() => [
        { key: "short", label: `Chưa đủ giá ${shortYear}`, count: live.filter((r) => r.short).length, tone: "warn" },
        { key: "clash", label: "Trùng giá", count: rows.filter((r) => r.clash).length, tone: "warn" },
      ]}
      facets={[
        ...(one ? [] : [{ columnId: "category", label: "Loại", options: [...new Set(rows.map((r) => r.category))].map((c) => ({ value: c, label: PRODUCT_CATEGORY_LABEL[c as ProductCategory] })) }]),
        { columnId: "region", label: "Vùng", options: REGIONS.map((r) => ({ value: r, label: REGION_LABEL[r] })) },
        { columnId: "supplier", label: "NCC", options: sups.map((s) => ({ value: s, label: s })) },
        { columnId: "active", label: "Trạng thái", options: [{ value: "yes", label: "Đang dùng" }, { value: "no", label: "Ngưng" }] },
      ]}
      mobileCard={(r) => (
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">{nameOf(r)}<div className="text-xs text-muted-foreground">{[one ? "" : PRODUCT_CATEGORY_LABEL[r.category as ProductCategory], REGION_LABEL[r.region as Region], r.per, r.supplier].filter(Boolean).join(" · ")}</div>{periodOf(r)}</div>
          <div className={cn("shrink-0 text-right", r.byPax && "max-w-[45%]")}>{priceOf(r)}</div>
        </div>
      )}
    />
  );
}

/** Thêm dịch vụ: 6 ô, không mã, không lựa chọn. Hạng phòng / cabin thêm ở hồ sơ NCC, tuyến xe ở tab Xe. */
export function AddServiceDialog({ cats, suppliers }: { cats: ProductCategory[]; suppliers: { id: string; name: string }[] }) {
  const [per, setPer] = useState("PAX");
  return (
    <ActionDialog trigger={<Button size="sm"><Plus /> Thêm dịch vụ</Button>} title="Thêm dịch vụ" action={createService} formClassName="sm:grid-cols-2">
      {(e) => (
        <>
          <Field label="Tên dịch vụ *" htmlFor="sv-name" error={e.name} className="sm:col-span-2"><Input id="sv-name" name="name" placeholder="Hạ Long 1 ngày · Tên tàu" /></Field>
          <Field label={cats.length > 1 ? "Loại *" : "Loại"} htmlFor="sv-cat" error={e.category}><NativeSelect id="sv-cat" name="category" defaultValue={cats.length > 1 ? "" : cats[0]}>{cats.length > 1 && <option value="">— Chọn loại —</option>}{cats.map((c) => <option key={c} value={c}>{PRODUCT_CATEGORY_LABEL[c]}</option>)}</NativeSelect></Field>
          <Field label="Vùng" htmlFor="sv-region"><NativeSelect id="sv-region" name="region" defaultValue=""><option value="">Mọi vùng</option>{REGIONS.map((r) => <option key={r} value={r}>{REGION_LABEL[r]}</option>)}</NativeSelect></Field>
          <Field label="Tính theo" htmlFor="sv-per">
            <NativeSelect id="sv-per" name="per" value={per} onChange={(x) => setPer(x.target.value)}><option value="PAX">Khách</option><option value="UNIT">Chiếc, nhiều khách / chiếc</option><option value="GROUP">Cả đoàn</option><option value="DAY">Ngày</option></NativeSelect>
          </Field>
          {per === "UNIT" && <Field label="Số khách / chiếc" htmlFor="sv-pp" error={e.perPax}><Input id="sv-pp" name="perPax" inputMode="numeric" defaultValue="2" /></Field>}
          <Field label="Giá vốn (VND)" htmlFor="sv-cost" error={e.cost} info="Dùng từ hôm nay tới hết năm sau. Giá cao điểm, Tết, theo số khách thêm ở trang dịch vụ."><NumField id="sv-cost" name="cost" placeholder="1.200.000" /></Field>
          <Field label="Nhà cung cấp" htmlFor="sv-sup"><NativeSelect id="sv-sup" name="supplierId" defaultValue=""><option value="">—</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</NativeSelect></Field>
        </>
      )}
    </ActionDialog>
  );
}
