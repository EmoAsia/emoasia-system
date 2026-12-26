"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Pencil, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { resyncTransport, saveHoliday, saveRoute, saveTariff, saveTollSegment } from "@/app/actions/transport";
import { ActionDialog } from "@/components/action-dialog";
import { DataTable } from "@/components/data-table";
import { Field, NativeSelect } from "@/components/form-field";
import { Pill } from "@/components/lean";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { REGIONS, REGION_LABEL, type Region } from "@/lib/domain/catalog";
import { HOLIDAY_KINDS, HOLIDAY_KIND_LABEL, ROUTE_KINDS, ROUTE_KIND_LABEL, type RouteKind, type TollSegment, type TransportHoliday, type TransportRoute, type TransportTariff, tariffHref } from "@/lib/domain/transport";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface Opt { id: string; label: string }
export type SegmentOpt = Opt;
const dmy = (d: string) => d.split("-").reverse().join("/");
const regionLabel = (r?: string) => (r ? REGION_LABEL[r as Region] ?? r : "Mọi miền");

// ---------------- Tuyến xe ----------------

export interface RouteRow {
  id: string;
  code: string;
  name: string;
  aliases: string;
  region: string;
  kind: RouteKind;
  km: number | null;
  suppliers: number;
  /** Giá chuẩn xe 16 chỗ (hoặc loại xe đầu tiên có giá) */
  std: { price: number; vehicle: string; supplier: string; preferred: boolean; how: string } | null;
  active: boolean;
  route: TransportRoute;
  /** segmentId → số lượt */
  tolls: Record<string, number>;
  /** Phí cao tốc cả tuyến xe 16 chỗ */
  toll16: number;
  mountain: boolean;
}

export function RoutesTable({ rows, cities, segments, edit }: { rows: RouteRow[]; cities: Opt[]; segments: SegmentOpt[]; edit: boolean }) {
  const columns: ColumnDef<RouteRow, unknown>[] = [
    {
      accessorKey: "name",
      header: "Tuyến",
      meta: { label: "Tuyến" },
      enableHiding: false,
      cell: ({ row: { original: r } }) => (
        <div className="min-w-64">
          <div className={cn("font-medium", !r.active && "text-muted-foreground line-through")}>{r.name}</div>
          <div className="text-xs text-muted-foreground"><span className="font-mono">{r.code}</span>{r.aliases && <> · {r.aliases}</>}</div>
          {(r.mountain || r.toll16 > 0) && (
            <div className="mt-0.5 flex flex-wrap gap-1">
              {r.mountain && <Pill tone="violet">Miền núi</Pill>}
              {r.toll16 > 0 && <Pill tone="blue" title="Phí cao tốc cả tuyến, xe 16 chỗ">Cao tốc {money(r.toll16)}</Pill>}
            </div>
          )}
        </div>
      ),
    },
    { accessorKey: "region", header: "Miền", meta: { label: "Miền" }, cell: ({ getValue }) => regionLabel(getValue() as string) },
    { accessorKey: "kind", header: "Loại tuyến", meta: { label: "Loại tuyến" }, cell: ({ getValue }) => <span className="text-sm">{ROUTE_KIND_LABEL[getValue() as RouteKind]}</span> },
    { accessorKey: "km", header: "Km chuẩn", meta: { label: "Km chuẩn", align: "right" }, cell: ({ getValue }) => (getValue() as number | null) ?? <span className="text-muted-foreground">—</span> },
    { accessorKey: "suppliers", header: "Nhà xe có giá", meta: { label: "Nhà xe có giá", align: "right" }, cell: ({ getValue }) => (getValue() as number) || <span className="text-amber-700 dark:text-amber-300">0</span> },
    {
      id: "std",
      accessorFn: (r) => r.std?.price ?? -1,
      header: "Giá chuẩn",
      meta: { label: "Giá chuẩn", align: "right" },
      cell: ({ row: { original: r } }) =>
        r.std ? (
          <div className="text-right tabular-nums">
            {money(r.std.price)} <span className="text-xs text-muted-foreground">· {r.std.vehicle}</span>
            <div className="text-xs text-muted-foreground" title={r.std.how}>{r.std.preferred ? "ưu tiên" : "rẻ nhất"}: {r.std.supplier}</div>
          </div>
        ) : <span className="text-muted-foreground">—</span>,
    },
    ...(edit ? [{
      id: "edit",
      header: "",
      enableHiding: false,
      enableSorting: false,
      cell: ({ row: { original: r } }) => <RouteDialog r={r.route} cities={cities} segments={segments} tolls={r.tolls} />,
    } as ColumnDef<RouteRow, unknown>] : []),
  ];
  return (
    <DataTable
      storageKey="transport-routes"
      columns={columns}
      data={rows}
      searchText={(r) => `${r.name} ${r.code} ${r.aliases}`}
      searchPlaceholder="Tìm tuyến, mã, tên khác…"
      initialSorting={[{ id: "name", desc: false }]}
      facets={[
        { columnId: "region", label: "Miền", options: REGIONS.map((r) => ({ value: r, label: REGION_LABEL[r] })) },
        { columnId: "kind", label: "Loại tuyến", options: ROUTE_KINDS.map((k) => ({ value: k, label: ROUTE_KIND_LABEL[k] })) },
      ]}
    />
  );
}

export function RouteDialog({ r, cities, segments, tolls = {} }: { r?: TransportRoute; cities: Opt[]; segments: SegmentOpt[]; tolls?: Record<string, number> }) {
  const [sel, setSel] = useState<string[]>(r?.cityIds ?? []);
  return (
    <ActionDialog
      trigger={r ? <Button variant="ghost" size="icon" aria-label={`Sửa ${r.name}`}><Pencil /></Button> : <Button size="sm"><Plus /> Thêm tuyến</Button>}
      title={r ? `Sửa tuyến: ${r.name}` : "Thêm tuyến xe"}
      info="Mỗi tuyến là 1 dịch vụ xe; loại xe báo giá tự chọn theo số khách. Km dùng tính giá báo (km × đơn giá của miền) và cho nhà xe không ghi km riêng. Tên khác giúp import tự ghép tuyến."
      action={saveRoute.bind(null, r?.id)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên tuyến *" htmlFor="name" error={e.name} className="sm:col-span-2"><Input id="name" name="name" defaultValue={r?.name} placeholder="Hà Nội - Ninh Bình - Hà Nội (1 ngày)" /></Field>
          <Field label="Mã" htmlFor="code" error={e.code}><Input id="code" name="code" defaultValue={r?.code} placeholder="Tự tạo từ tên" className="font-mono uppercase" /></Field>
          <Field label="Tên tiếng Anh" htmlFor="nameEn"><Input id="nameEn" name="nameEn" defaultValue={r?.nameEn} /></Field>
          <Field label="Miền" htmlFor="region">
            <NativeSelect id="region" name="region" defaultValue={r?.region ?? ""}>
              <option value="">—</option>
              {REGIONS.map((x) => <option key={x} value={x}>{REGION_LABEL[x]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Loại tuyến" htmlFor="kind">
            <NativeSelect id="kind" name="kind" defaultValue={r?.kind ?? "DAY"}>
              {ROUTE_KINDS.map((k) => <option key={k} value={k}>{ROUTE_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Km" htmlFor="km" error={e.km}><Input id="km" name="km" inputMode="decimal" defaultValue={r?.km ?? ""} /></Field>
          <Field label="Số ngày" htmlFor="days" error={e.days}><Input id="days" name="days" inputMode="decimal" defaultValue={r?.days ?? ""} /></Field>
          <Field label="Số chỗ tối đa" htmlFor="maxSeats" error={e.maxSeats} info="Xe lớn hơn không chạy được tuyến này (nội thị Sapa: 16). Đoàn đông thì báo giá dùng xe lớn nhất được phép và tăng số xe."><Input id="maxSeats" name="maxSeats" inputMode="numeric" defaultValue={r?.maxSeats ?? ""} placeholder="Không giới hạn" /></Field>
          <Field label="Thành phố" className="sm:col-span-2">
            <div className="flex max-h-32 flex-wrap gap-x-4 gap-y-1.5 overflow-y-auto rounded-md border p-2">
              {cities.map((c) => (
                <label key={c.id} className="flex items-center gap-1.5 text-sm">
                  <Checkbox name="cityIds" value={c.id} checked={sel.includes(c.id)} onCheckedChange={(v) => setSel((s) => (v ? [...s, c.id] : s.filter((x) => x !== c.id)))} />
                  {c.label}
                </label>
              ))}
            </div>
          </Field>
          <Field label="Cao tốc đi qua (số lượt, khứ hồi = 2)" className="sm:col-span-2" info="Giá theo km của nhà xe chưa gồm cao tốc được cộng phí các đoạn này theo hạng xe.">
            <div className="grid max-h-40 gap-1.5 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
              {segments.map((x) => (
                <label key={x.id} className="flex items-center gap-2 text-sm">
                  <Input name={`toll.${x.id}`} inputMode="numeric" defaultValue={tolls[x.id] ?? ""} placeholder="0" aria-label={`Số lượt ${x.label}`} className="h-7 w-12 text-right" />
                  <span className="min-w-0 truncate">{x.label}</span>
                </label>
              ))}
              {segments.length === 0 && <span className="text-sm text-muted-foreground">Chưa có đoạn cao tốc (tab Cao tốc)</span>}
            </div>
          </Field>
          <div className="flex items-center gap-2">
            <Checkbox id="route-mountain" name="mountain" defaultChecked={r?.mountain ?? false} />
            <Label htmlFor="route-mountain">Tuyến miền núi (+ % miền núi của nhà xe)</Label>
          </div>
          <Field label="Tên khác (cách nhau dấu phẩy)" htmlFor="aliases" className="sm:col-span-2">
            <Textarea id="aliases" name="aliases" rows={2} defaultValue={r?.aliases.join(", ")} placeholder="City tour HN, Full day Hanoi city tour" />
          </Field>
          <Field label="Ghi chú" htmlFor="note" className="sm:col-span-2"><Textarea id="note" name="note" rows={2} defaultValue={r?.note} /></Field>
          <Field label="Thứ tự" htmlFor="sort" error={e.sort}><Input id="sort" name="sort" inputMode="numeric" defaultValue={r?.sort ?? ""} /></Field>
          <div className="flex items-center gap-2 self-end pb-2">
            <Checkbox id="route-active" name="active" defaultChecked={r?.active ?? true} />
            <Label htmlFor="route-active">Đang dùng</Label>
          </div>
        </>
      )}
    </ActionDialog>
  );
}

// ---------------- Biểu giá ----------------

export interface TariffRow {
  id: string;
  supplierId: string;
  supplier: string;
  name: string;
  region: string;
  valid: string;
  validTo: string;
  preferred: boolean;
  method: string;
  flags: string;
  routes: number;
  status: "active" | "expired" | "off";
}

export function TariffsTable({ rows }: { rows: TariffRow[] }) {
  const columns: ColumnDef<TariffRow, unknown>[] = [
    {
      accessorKey: "supplier",
      header: "Nhà xe",
      meta: { label: "Nhà xe" },
      enableHiding: false,
      cell: ({ row: { original: r } }) => (
        <div className="min-w-48">
          <Link href={tariffHref(r.supplierId, r.id)} className="font-medium hover:underline">{r.supplier}</Link>
          <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {r.name}
            {r.preferred && <Pill tone="green">Ưu tiên</Pill>}
            {r.status === "expired" && <Pill tone="amber">Hết hạn</Pill>}
            {r.status === "off" && <Pill>Ngưng</Pill>}
          </div>
        </div>
      ),
    },
    { accessorKey: "region", header: "Miền", meta: { label: "Miền" }, cell: ({ getValue }) => regionLabel(getValue() as string) },
    { accessorKey: "valid", header: "Hiệu lực", meta: { label: "Hiệu lực" }, cell: ({ getValue }) => <span className="whitespace-nowrap text-sm">{getValue() as string}</span> },
    { accessorKey: "method", header: "Cách tính", meta: { label: "Cách tính" }, cell: ({ getValue }) => <span className="text-sm">{getValue() as string}</span> },
    { accessorKey: "routes", header: "Tuyến có giá", meta: { label: "Tuyến có giá", align: "right" } },
    { accessorKey: "flags", header: "Đã gồm", meta: { label: "Đã gồm" }, cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{(getValue() as string) || "—"}</span> },
    { accessorKey: "status", header: "Trạng thái", meta: { label: "Trạng thái" }, cell: () => null },
  ];
  return (
    <DataTable
      storageKey="transport-tariffs"
      columns={columns}
      data={rows}
      rowHref={(r) => tariffHref(r.supplierId, r.id)}
      searchText={(r) => `${r.supplier} ${r.name}`}
      searchPlaceholder="Tìm nhà xe, biểu giá…"
      initialHidden={{ status: false }}
      initialSorting={[{ id: "supplier", desc: false }]}
      facets={[
        { columnId: "region", label: "Miền", options: REGIONS.map((r) => ({ value: r, label: REGION_LABEL[r] })) },
        { columnId: "status", label: "Trạng thái", options: [{ value: "active", label: "Đang dùng" }, { value: "expired", label: "Hết hạn" }, { value: "off", label: "Ngưng" }] },
      ]}
    />
  );
}

const triVal = (v?: boolean) => (v === undefined || v === null ? "" : v ? "yes" : "no");

function TriSelect({ name, label, value }: { name: string; label: string; value?: boolean }) {
  return (
    <Field label={label} htmlFor={name}>
      <NativeSelect id={name} name={name} defaultValue={triVal(value)}>
        <option value="">Chưa rõ</option>
        <option value="yes">Đã gồm</option>
        <option value="no">Chưa gồm</option>
      </NativeSelect>
    </Field>
  );
}

export function TariffDialog({ t, suppliers, trigger, supplierId }: { t?: TransportTariff; suppliers: (Opt & { transport?: boolean })[]; trigger?: React.ReactNode; supplierId?: string }) {
  const year = new Date().getFullYear();
  return (
    <ActionDialog
      trigger={trigger ?? (t ? <Button variant="outline" size="sm"><Pencil /> Sửa thông tin</Button> : <Button size="sm"><Plus /> Thêm biểu giá</Button>)}
      title={t ? `Sửa biểu giá: ${t.supplierName}` : "Thêm biểu giá nhà xe"}
      info="Mỗi biểu giá là bảng giá của 1 nhà xe trong 1 thời kỳ. Biểu giá ưu tiên của miền là nguồn giá chuẩn khi báo giá; mỗi miền 1 biểu giá ưu tiên. Đơn giá/km chỉ áp cho tuyến cùng miền (để trống miền = mọi miền)."
      action={saveTariff.bind(null, t?.id)}
      formClassName="sm:grid-cols-2"
      className="sm:max-w-2xl"
    >
      {(e) => (
        <>
          <Field label="Nhà xe *" htmlFor="supplierId" error={e.supplierId} className="sm:col-span-2">
            <NativeSelect id="supplierId" name="supplierId" defaultValue={t?.supplierId ?? supplierId ?? ""}>
              <option value="">— Chọn nhà cung cấp —</option>
              <optgroup label="Nhà xe">{suppliers.filter((s) => s.transport).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>
              <optgroup label="NCC khác">{suppliers.filter((s) => !s.transport).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>
            </NativeSelect>
          </Field>
          <Field label="Tên biểu giá *" htmlFor="name" error={e.name}><Input id="name" name="name" defaultValue={t?.name} placeholder={`Bảng giá ${year}`} /></Field>
          <Field label="Miền" htmlFor="region">
            <NativeSelect id="region" name="region" defaultValue={t?.region ?? ""}>
              <option value="">Mọi miền</option>
              {REGIONS.map((x) => <option key={x} value={x}>{REGION_LABEL[x]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Hiệu lực từ *" htmlFor="validFrom" error={e.validFrom}><Input id="validFrom" name="validFrom" type="date" defaultValue={t?.validFrom ?? `${year}-01-01`} /></Field>
          <Field label="Đến *" htmlFor="validTo" error={e.validTo}><Input id="validTo" name="validTo" type="date" defaultValue={t?.validTo ?? `${year}-12-31`} /></Field>
          <TriSelect name="vatIncluded" label="VAT" value={t?.vatIncluded} />
          <TriSelect name="tollIncluded" label="Phí cao tốc" value={t?.tollIncluded} />
          <TriSelect name="overnightIncluded" label="Lưu đêm lái xe" value={t?.overnightIncluded} />
          <Field label="Lưu đêm (đ/đêm)" htmlFor="overnightFee" error={e.overnightFee}><Input id="overnightFee" name="overnightFee" inputMode="numeric" defaultValue={t?.overnightFee ?? ""} /></Field>
          <Field label="Ngoài giờ (đ/giờ)" htmlFor="overtimeFeeHour" error={e.overtimeFeeHour}><Input id="overtimeFeeHour" name="overtimeFeeHour" inputMode="numeric" defaultValue={t?.overtimeFeeHour ?? ""} /></Field>
          <Field label="Đón / tiễn đêm (đ/lượt)" htmlFor="nightFee" error={e.nightFee}><Input id="nightFee" name="nightFee" inputMode="numeric" defaultValue={t?.nightFee ?? ""} /></Field>
          <Field label="Lễ tết (+%)" htmlFor="holidayPct" error={e.holidayPct}><Input id="holidayPct" name="holidayPct" inputMode="decimal" defaultValue={t?.holidayPct ?? ""} /></Field>
          <Field label="Miền núi (+%)" htmlFor="mountainPct" error={e.mountainPct}><Input id="mountainPct" name="mountainPct" inputMode="decimal" defaultValue={t?.mountainPct ?? ""} /></Field>
          <Field label="Ghi chú điều kiện" htmlFor="note" className="sm:col-span-2"><Textarea id="note" name="note" rows={3} defaultValue={t?.note} placeholder="Ngày lễ áp dụng, điều khoản xăng dầu, tip lái xe…" /></Field>
          <div className="flex items-center gap-2">
            <Checkbox id="tariff-preferred" name="preferred" defaultChecked={t?.preferred ?? false} />
            <Label htmlFor="tariff-preferred">Nhà xe ưu tiên của miền</Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="tariff-active" name="active" defaultChecked={t?.active ?? true} />
            <Label htmlFor="tariff-active">Đang dùng</Label>
          </div>
        </>
      )}
    </ActionDialog>
  );
}

export function ResyncButton() {
  const [pending, start] = useRun();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() => start(async () => {
        const r = await resyncTransport();
        if (r.error) toast.error(r.error);
        else toast.success(`Đã tính lại: ${r.products} dịch vụ xe, ${r.prices} dòng giá`);
      })}
    >
      <RefreshCw className={cn(pending && "animate-spin")} /> Tính lại giá danh mục
    </Button>
  );
}

// ---------------- Cao tốc / ngày lễ ----------------

export function SegmentDialog({ s }: { s?: TollSegment }) {
  return (
    <ActionDialog
      trigger={s ? <Button variant="ghost" size="icon" aria-label={`Sửa ${s.name}`}><Pencil /></Button> : <Button size="sm" variant="outline"><Plus /> Thêm đoạn cao tốc</Button>}
      title={s ? `Sửa: ${s.name}` : "Thêm đoạn cao tốc"}
      info="Phí 1 chiều theo hạng xe qua trạm: dưới 12 chỗ (4–11 chỗ, limousine 9 / 11), 12–30 chỗ (16, 29, limousine 28), từ 31 chỗ (35, 45). Lưu là giá các tuyến đi qua đoạn này cập nhật."
      action={saveTollSegment.bind(null, s?.id)}
      formClassName="sm:grid-cols-3"
    >
      {(e) => (
        <>
          <Field label="Tên đoạn *" htmlFor="name" error={e.name} className="sm:col-span-2"><Input id="name" name="name" defaultValue={s?.name} placeholder="CT Nội Bài – Lào Cai (CT05)" /></Field>
          <Field label="Mã *" htmlFor="code" error={e.code}><Input id="code" name="code" defaultValue={s?.code} placeholder="HN-LC" className="font-mono uppercase" /></Field>
          <Field label="Miền" htmlFor="region">
            <NativeSelect id="region" name="region" defaultValue={s?.region ?? ""}>
              <option value="">—</option>
              {REGIONS.map((x) => <option key={x} value={x}>{REGION_LABEL[x]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Km" htmlFor="km" error={e.km}><Input id="km" name="km" inputMode="decimal" defaultValue={s?.km ?? ""} /></Field>
          <Field label="Thứ tự" htmlFor="sort"><Input id="sort" name="sort" inputMode="numeric" defaultValue={s?.sort ?? ""} /></Field>
          <Field label="Dưới 12 chỗ (đ)" htmlFor="priceC1" error={e.priceC1}><Input id="priceC1" name="priceC1" inputMode="numeric" defaultValue={s?.priceC1 ?? ""} /></Field>
          <Field label="12–30 chỗ (đ)" htmlFor="priceC2" error={e.priceC2}><Input id="priceC2" name="priceC2" inputMode="numeric" defaultValue={s?.priceC2 ?? ""} /></Field>
          <Field label="Từ 31 chỗ (đ)" htmlFor="priceC3" error={e.priceC3}><Input id="priceC3" name="priceC3" inputMode="numeric" defaultValue={s?.priceC3 ?? ""} /></Field>
          <Field label="Ghi chú" htmlFor="note" className="sm:col-span-3"><Input id="note" name="note" defaultValue={s?.note} /></Field>
          <div className="flex items-center gap-2">
            <Checkbox id="seg-active" name="active" defaultChecked={s?.active ?? true} />
            <Label htmlFor="seg-active">Đang dùng</Label>
          </div>
        </>
      )}
    </ActionDialog>
  );
}

export function HolidayDialog({ h }: { h?: TransportHoliday }) {
  return (
    <ActionDialog
      trigger={h ? <Button variant="ghost" size="icon" aria-label={`Sửa ${h.name}`}><Pencil /></Button> : <Button size="sm" variant="outline"><Plus /> Thêm ngày lễ</Button>}
      title={h ? `Sửa: ${h.name}` : "Thêm ngày lễ"}
      info="Nhà xe có % lễ tết: trong khoảng ngày này giá xe cộng % (trên phần xe, không tính cao tốc / lưu đêm). Báo giá tự lấy giá theo ngày đi."
      action={saveHoliday.bind(null, h?.id)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên *" htmlFor="name" error={e.name} className="sm:col-span-2"><Input id="name" name="name" defaultValue={h?.name} placeholder="Tết Nguyên đán 2028" /></Field>
          <Field label="Từ ngày *" htmlFor="dateFrom" error={e.dateFrom}><Input id="dateFrom" name="dateFrom" type="date" defaultValue={h?.dateFrom} /></Field>
          <Field label="Đến ngày *" htmlFor="dateTo" error={e.dateTo}><Input id="dateTo" name="dateTo" type="date" defaultValue={h?.dateTo} /></Field>
          <Field label="Loại" htmlFor="kind">
            <NativeSelect id="kind" name="kind" defaultValue={h?.kind ?? "PEAK"}>
              {HOLIDAY_KINDS.map((k) => <option key={k} value={k}>{HOLIDAY_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <div className="flex items-center gap-2 self-end pb-2">
            <Checkbox id="hol-active" name="active" defaultChecked={h?.active ?? true} />
            <Label htmlFor="hol-active">Đang dùng</Label>
          </div>
        </>
      )}
    </ActionDialog>
  );
}

// ---------------- So giá ----------------

export interface CompareData {
  routes: { id: string; name: string; code: string; region: string; km: number | null }[];
  tariffs: { id: string; supplierId: string; supplier: string; region: string; preferred: boolean }[];
  vehicles: Opt[];
  /** `${routeId}|${vehicleId}` → giá định mức của bảng tính giá */
  std?: Record<string, number>;
  /** `${routeId}|${vehicleId}|${tariffId}` → giá */
  prices: Record<string, { price: number; km?: number; how: string }>;
}

export function CompareView({ data }: { data: CompareData }) {
  const [region, setRegion] = useState<string>("NORTH");
  const [vehicle, setVehicle] = useState<string>(data.vehicles.find((v) => v.label === "16 chỗ")?.id ?? data.vehicles[0]?.id ?? "");
  const [q, setQ] = useState("");
  const routes = useMemo(
    () => data.routes.filter((r) => (region === "" || r.region === region) && (!q || `${r.name} ${r.code}`.toLowerCase().includes(q.toLowerCase()))),
    [data.routes, region, q],
  );
  const tariffs = useMemo(
    () => data.tariffs.filter((t) => routes.some((r) => data.prices[`${r.id}|${vehicle}|${t.id}`])),
    [data.tariffs, data.prices, routes, vehicle],
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Miền" htmlFor="cmp-region">
          <NativeSelect id="cmp-region" value={region} onChange={(e) => setRegion(e.target.value)}>
            <option value="">Tất cả</option>
            {REGIONS.map((x) => <option key={x} value={x}>{REGION_LABEL[x]}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Loại xe" htmlFor="cmp-vehicle">
          <NativeSelect id="cmp-vehicle" value={vehicle} onChange={(e) => setVehicle(e.target.value)}>
            {data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Tìm tuyến" htmlFor="cmp-q"><Input id="cmp-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tên hoặc mã tuyến" /></Field>
      </div>
      {tariffs.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">Chưa có nhà xe nào có giá cho loại xe này ở miền đã chọn.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="sticky left-0 bg-muted/50 px-3 py-2 text-left font-medium">Tuyến</th>
                <th className="px-3 py-2 text-right font-medium">Định mức<div className="font-normal">giá báo khách</div></th>
                {tariffs.map((t) => (
                  <th key={t.id} className="px-3 py-2 text-right font-medium">
                    <Link href={tariffHref(t.supplierId, t.id)} className="hover:underline">{t.supplier}</Link>
                    {t.preferred && <div className="font-normal text-emerald-700 dark:text-emerald-300">ưu tiên</div>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {routes.map((r) => {
                const cells = tariffs.map((t) => data.prices[`${r.id}|${vehicle}|${t.id}`]);
                const vals = cells.filter(Boolean).map((c) => c!.price);
                if (!vals.length) return null;
                const min = Math.min(...vals);
                return (
                  <tr key={r.id} className="border-t">
                    <td className="sticky left-0 bg-card px-3 py-2">
                      <div className="min-w-56 font-medium">{r.name}</div>
                      <div className="text-xs text-muted-foreground"><span className="font-mono">{r.code}</span>{r.km ? ` · ${r.km} km` : ""}</div>
                    </td>
                    <td className="bg-primary/5 px-3 py-2 text-right font-medium tabular-nums">{data.std?.[`${r.id}|${vehicle}`] !== undefined ? money(data.std[`${r.id}|${vehicle}`]) : <span className="font-normal text-muted-foreground">—</span>}</td>
                    {cells.map((c, i) => (
                      <td key={tariffs[i].id} title={c?.how} className={cn("px-3 py-2 text-right tabular-nums", c && vals.length > 1 && c.price === min && "bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200")}>
                        {c ? <>{money(c.price)}{(() => { const s = data.std?.[`${r.id}|${vehicle}`]; const df = s === undefined ? 0 : c.price - s; return df ? <div className={cn("text-xs font-normal", df > 0 ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300")}>{df > 0 ? "cao hơn" : "thấp hơn"} {money(Math.abs(df))}</div> : null; })()}</> : <span className="text-muted-foreground">—</span>}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
