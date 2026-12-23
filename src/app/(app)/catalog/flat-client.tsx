"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { createService, setServicePrice } from "@/app/actions/catalog";
import { ActionDialog } from "@/components/action-dialog";
import { DataTable } from "@/components/data-table";
import { Field, NativeSelect } from "@/components/form-field";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PRODUCT_CATEGORY_LABEL, REGIONS, REGION_LABEL, type ProductCategory, type Region } from "@/lib/domain/catalog";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import { OtherTabs, type TabNames } from "./rate-tables";

export interface FlatRow {
  id: string;
  name: string;
  category: string;
  region: string;
  /** "Khách" · "2 khách / chiếc" · "Cả đoàn" */
  per: string;
  supplier: string;
  cost: number | null;
  /** Chữ giá khi không sửa được tại chỗ (USD, theo số khách, nhiều mùa) */
  text: string;
  editable: boolean;
  warn: boolean;
  active: string;
}

function PriceInput({ r }: { r: FlatRow }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text !== null) {
      const v = Number(text.replace(/[^\d]/g, ""));
      if (v > 0 && v !== r.cost) start(async () => {
        const x = await setServicePrice(r.id, v);
        if (x.error) toast.error(x.error); else toast.success("Đã lưu giá");
        router.refresh();
      });
    }
    setText(null);
  };
  return (
    <input inputMode="numeric" aria-label={`Giá vốn ${r.name}`} disabled={pending} value={text ?? (r.cost ? r.cost.toLocaleString("vi-VN") : "")} placeholder="Nhập giá" onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.currentTarget.select()} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setText(null); }}
      className="h-8 w-28 rounded-md border bg-card px-2 text-right tabular-nums disabled:opacity-60" />
  );
}

/** Tab Tour ghép / Vé / Guide & khác: mỗi dịch vụ một dòng, sửa giá ngay trên bảng */
export function FlatServices({ packed, tab, cats, others, initialQ, add }: { packed: PackedRows<FlatRow>; tab: string; cats: ProductCategory[]; others: TabNames[]; initialQ?: string; add?: React.ReactNode }) {
  const rows = unpackRows(packed);
  const one = cats.length === 1;
  const columns: ColumnDef<FlatRow, unknown>[] = [
    {
      accessorKey: "name", header: "Dịch vụ", meta: { label: "Dịch vụ" }, enableHiding: false,
      cell: ({ row: { original: r } }) => (
        <div className="max-w-lg min-w-56"><Link href={`/catalog/${r.id}`} className="font-medium hover:underline">{r.name}</Link>
          {r.active === "no" && <ToneBadge t="gray" className="ml-2">Ngưng</ToneBadge>}{r.warn && <ToneBadge t="amber" className="ml-2">Cần rà</ToneBadge>}</div>
      ),
    },
    ...(one ? [] : [{ accessorKey: "category", header: "Loại", meta: { label: "Loại" }, cell: ({ getValue }) => PRODUCT_CATEGORY_LABEL[getValue() as ProductCategory] } satisfies ColumnDef<FlatRow, unknown>]),
    { accessorKey: "region", header: "Vùng", meta: { label: "Vùng" }, cell: ({ getValue }) => REGION_LABEL[getValue() as Region] ?? "—" },
    { accessorKey: "per", header: "Tính theo", meta: { label: "Tính theo" } },
    { accessorKey: "supplier", header: "Nhà cung cấp", meta: { label: "Nhà cung cấp" }, cell: ({ getValue }) => (getValue() as string) || <span className="text-muted-foreground">Chưa gắn</span> },
    { accessorKey: "cost", header: "Giá vốn", meta: { label: "Giá vốn", align: "right" }, cell: ({ row: { original: r } }) => (r.editable ? <PriceInput key={`${r.id}:${r.cost}`} r={r} /> : <span className="whitespace-nowrap tabular-nums">{r.text || "Chưa có"}</span>) },
    { accessorKey: "active", header: "Trạng thái", meta: { label: "Trạng thái" }, cell: () => null },
  ];
  const sups = [...new Set(rows.map((r) => r.supplier).filter(Boolean))].sort();
  return (
    <DataTable
      storageKey={`catalog-flat-${tab}`} columns={columns} data={rows} toolbar={add ? <span key="add">{add}</span> : undefined} initialQuery={initialQ} searchNote={(q) => <OtherTabs q={q} others={others} />}
      searchText={(r) => `${r.name} ${r.supplier} ${r.warn ? "cần rà" : ""}`} searchPlaceholder="Tìm dịch vụ, NCC…" initialHidden={{ active: false }}
      facets={[
        ...(one ? [] : [{ columnId: "category", label: "Loại", options: [...new Set(rows.map((r) => r.category))].map((c) => ({ value: c, label: PRODUCT_CATEGORY_LABEL[c as ProductCategory] })) }]),
        { columnId: "region", label: "Vùng", options: REGIONS.map((r) => ({ value: r, label: REGION_LABEL[r] })) },
        { columnId: "supplier", label: "NCC", options: sups.map((s) => ({ value: s, label: s })) },
        { columnId: "active", label: "Trạng thái", options: [{ value: "yes", label: "Đang dùng" }, { value: "no", label: "Ngưng" }] },
      ]}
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
          <Field label="Loại" htmlFor="sv-cat"><NativeSelect id="sv-cat" name="category" defaultValue={cats[0]}>{cats.map((c) => <option key={c} value={c}>{PRODUCT_CATEGORY_LABEL[c]}</option>)}</NativeSelect></Field>
          <Field label="Vùng" htmlFor="sv-region"><NativeSelect id="sv-region" name="region" defaultValue=""><option value="">Mọi vùng</option>{REGIONS.map((r) => <option key={r} value={r}>{REGION_LABEL[r]}</option>)}</NativeSelect></Field>
          <Field label="Tính theo" htmlFor="sv-per">
            <NativeSelect id="sv-per" name="per" value={per} onChange={(x) => setPer(x.target.value)}><option value="PAX">Khách</option><option value="UNIT">Chiếc, nhiều khách / chiếc</option><option value="GROUP">Cả đoàn</option><option value="DAY">Ngày</option></NativeSelect>
          </Field>
          {per === "UNIT" && <Field label="Số khách / chiếc" htmlFor="sv-pp" error={e.perPax}><Input id="sv-pp" name="perPax" inputMode="numeric" defaultValue="2" /></Field>}
          <Field label="Giá vốn (VND)" htmlFor="sv-cost" error={e.cost}><Input id="sv-cost" name="cost" inputMode="numeric" placeholder="1.200.000" /></Field>
          <Field label="Nhà cung cấp, không bắt buộc" htmlFor="sv-sup"><NativeSelect id="sv-sup" name="supplierId" defaultValue=""><option value="">—</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</NativeSelect></Field>
        </>
      )}
    </ActionDialog>
  );
}
