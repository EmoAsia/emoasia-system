"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Save } from "lucide-react";
import { toast } from "sonner";
import { saveTariffGrid } from "@/app/actions/transport";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRun } from "@/components/use-run";
import { REGIONS, REGION_LABEL, type Region } from "@/lib/domain/catalog";
import { quoteHow, tariffQuote, tollClassOf, type RouteKind, type TariffKm, type TariffPrice, type TariffRate } from "@/lib/domain/transport";
import { lowPrice } from "@/lib/domain/price-edit";
import { money } from "@/lib/format";
import { readNum, showNum } from "@/lib/num-text";
import { cn } from "@/lib/utils";

interface RouteOpt { id: string; code: string; name: string; region: string | null; km: number | null; mountain: boolean; kind: RouteKind; days: number | null; toll: [number, number, number] }

/** Trống → undefined; không đọc được → NaN (báo lúc Lưu) */
const parse = (s: string, kind: "VND" | "KM") => { const n = readNum(s, kind); return n === null ? undefined : n ?? NaN; };
const parseMoney = (s: string) => parse(s, "VND"), parseKm = (s: string) => parse(s, "KM");

export function TariffGrid({ tariff, vehicles, routes, rates, kms, prices, edit }: {
  tariff: { id: string; region: string | null; updatedAt: string; tollIncluded?: boolean; overnightIncluded?: boolean; overnightFee?: number; mountainPct?: number };
  vehicles: { id: string; name: string; seats: number }[];
  routes: RouteOpt[];
  rates: TariffRate[];
  kms: TariffKm[];
  prices: TariffPrice[];
  edit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useRun();
  const [updatedAt, setUpdatedAt] = useState(tariff.updatedAt);
  const [rate, setRate] = useState<Record<string, string>>(() => Object.fromEntries(rates.map((r) => [r.vehicleTypeId, showNum(r.perKm, "VND")])));
  const [km, setKm] = useState<Record<string, string>>(() => Object.fromEntries(kms.map((k) => [k.routeId, showNum(k.km, "KM")])));
  const [fixed, setFixed] = useState<Record<string, string>>(() => Object.fromEntries(prices.map((p) => [`${p.routeId}|${p.vehicleTypeId}`, showNum(p.price, "VND")])));
  const [dirty, setDirty] = useState(false);
  const [region, setRegion] = useState<string>(tariff.region ?? "");
  const [onlyPriced, setOnlyPriced] = useState(kms.length + prices.length > 0 || rates.length > 0);
  const [allVehicles, setAllVehicles] = useState(rates.length + prices.length === 0);
  const [q, setQ] = useState("");

  const t = { ...tariff, region: (tariff.region ?? undefined) as Region | undefined };
  const seatsOf = new Map(vehicles.map((v) => [v.id, v.seats]));
  const quote = (r: RouteOpt, vid: string) => {
    const f = parseMoney(fixed[`${r.id}|${vid}`] ?? "");
    const k = parseKm(km[r.id] ?? "");
    const p = parseMoney(rate[vid] ?? "");
    return tariffQuote(t, { km: r.km ?? undefined, region: (r.region ?? undefined) as Region | undefined, mountain: r.mountain, kind: r.kind, days: r.days ?? undefined },
      f !== undefined && !Number.isNaN(f) ? f : undefined, k !== undefined && !Number.isNaN(k) ? k : undefined, p !== undefined && !Number.isNaN(p) ? p : undefined,
      r.toll[tollClassOf(seatsOf.get(vid) ?? 16) - 1]);
  };

  const shownVehicles = useMemo(
    () => (allVehicles ? vehicles : vehicles.filter((v) => (rate[v.id] ?? "") !== "" || Object.keys(fixed).some((k) => k.endsWith(`|${v.id}`) && fixed[k] !== ""))),
    [allVehicles, vehicles, rate, fixed],
  );
  const shownRoutes = routes.filter((r) =>
    (region === "" || r.region === region || (km[r.id] ?? "") !== "")
    && (!q || `${r.name} ${r.code}`.toLowerCase().includes(q.toLowerCase()))
    && (!onlyPriced || vehicles.some((v) => quote(r, v.id))));

  const set = <T,>(fn: (s: T) => T, setter: (f: (s: T) => T) => void) => { setter(fn); setDirty(true); };

  const save = () => start(async () => {
    const bad: string[] = [];
    const ratesIn = Object.entries(rate).flatMap(([vehicleTypeId, s]) => {
      const v = parseMoney(s); if (v === undefined) return []; if (Number.isNaN(v) || v <= 0 || lowPrice(v)) { bad.push(`đơn giá/km "${s}"`); return []; }
      return [{ vehicleTypeId, perKm: v }];
    });
    const kmsIn = Object.entries(km).flatMap(([routeId, s]) => {
      const v = parseKm(s); if (v === undefined) return []; if (Number.isNaN(v) || v <= 0) { bad.push(`km "${s}"`); return []; }
      return [{ routeId, km: v }];
    });
    const pricesIn = Object.entries(fixed).flatMap(([k, s]) => {
      const v = parseMoney(s); if (v === undefined) return []; if (Number.isNaN(v) || lowPrice(v)) { bad.push(`giá "${s}"`); return []; }
      const [routeId, vehicleTypeId] = k.split("|");
      return [{ routeId, vehicleTypeId, price: v }];
    });
    if (bad.length) return void toast.error(`Số không hợp lệ: ${bad.slice(0, 3).join(", ")}`);
    const r = await saveTariffGrid(tariff.id, { updatedAt, rates: ratesIn, kms: kmsIn, prices: pricesIn });
    if (r.error) return void toast.error(r.error);
    if (r.updatedAt) setUpdatedAt(r.updatedAt);
    setDirty(false);
    toast.success(r.synced ? `Đã lưu · danh mục: ${r.synced.products} dịch vụ xe, ${r.synced.prices} dòng giá` : "Đã lưu");
    router.refresh();
  });

  return (
    <div className="space-y-4">
      <section className="rounded-xl border bg-card p-4">
        <h2 className="mb-3 text-sm font-semibold">Đơn giá/km theo loại xe</h2>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {vehicles.map((v) => (
            <Field key={v.id} label={v.name} htmlFor={`rate-${v.id}`}>
              <Input id={`rate-${v.id}`} inputMode="numeric" disabled={!edit} value={rate[v.id] ?? ""} placeholder="—"
                onChange={(e) => set((s) => ({ ...s, [v.id]: e.target.value }), setRate)} className="text-right tabular-nums"
                onBlur={() => { const n = parseMoney(rate[v.id] ?? ""); if (n !== undefined && !Number.isNaN(n)) setRate((s) => ({ ...s, [v.id]: showNum(n, "VND") })); }} />
            </Field>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
        <Field label="Miền của tuyến" htmlFor="g-region">
          <NativeSelect id="g-region" value={region} onChange={(e) => setRegion(e.target.value)}>
            <option value="">Tất cả</option>
            {REGIONS.map((x) => <option key={x} value={x}>{REGION_LABEL[x]}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Tìm tuyến" htmlFor="g-q"><Input id="g-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tên hoặc mã" /></Field>
        <div className="flex items-center gap-2 pb-2">
          <Checkbox id="g-only" checked={onlyPriced} onCheckedChange={(v) => setOnlyPriced(!!v)} />
          <Label htmlFor="g-only">Chỉ tuyến có giá</Label>
        </div>
        <div className="flex items-center gap-2 pb-2">
          <Checkbox id="g-all" checked={allVehicles} onCheckedChange={(v) => setAllVehicles(!!v)} />
          <Label htmlFor="g-all">Hiện mọi loại xe</Label>
        </div>
        {edit && (
          <Button className="ml-auto" disabled={pending || !dirty} onClick={save}>
            <Save /> {pending ? "Đang lưu…" : dirty ? "Lưu biểu giá" : "Đã lưu"}
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="sticky left-0 z-10 bg-muted/50 px-3 py-2 text-left font-medium">Tuyến ({shownRoutes.length})</th>
              <th className="px-2 py-2 text-right font-medium">Km chuẩn</th>
              <th className="px-2 py-2 text-right font-medium">Km riêng</th>
              {shownVehicles.map((v) => <th key={v.id} className="px-2 py-2 text-right font-medium">{v.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {shownRoutes.map((r) => (
              <tr key={r.id} className="border-t">
                <td className="sticky left-0 z-10 bg-card px-3 py-1.5">
                  <div className="min-w-56 font-medium">{r.name}</div>
                  <div className="text-xs text-muted-foreground"><span className="font-mono">{r.code}</span>{r.region ? ` · ${REGION_LABEL[r.region as Region]}` : ""}</div>
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">{showNum(r.km, "KM") || "—"}</td>
                <td className="px-2 py-1.5">
                  <Input aria-label={`Km riêng ${r.name}`} inputMode="decimal" disabled={!edit} value={km[r.id] ?? ""} placeholder={showNum(r.km, "KM") || "—"}
                    onChange={(e) => set((s) => ({ ...s, [r.id]: e.target.value }), setKm)} onBlur={() => { const n = parseKm(km[r.id] ?? ""); if (n !== undefined && !Number.isNaN(n)) setKm((s) => ({ ...s, [r.id]: showNum(n, "KM") })); }} className="h-8 w-20 text-right tabular-nums placeholder:italic placeholder:text-muted-foreground/60" />
                </td>
                {shownVehicles.map((v) => {
                  const key = `${r.id}|${v.id}`;
                  const qv = quote(r, v.id);
                  const own = (fixed[key] ?? "") !== "";
                  return (
                    <td key={v.id} className="px-2 py-1.5">
                      <Input aria-label={`Giá trọn ${r.name} ${v.name}`} inputMode="numeric" disabled={!edit} value={fixed[key] ?? ""}
                        placeholder={qv && qv.source === "KM" ? money(qv.price) : "—"} title={qv?.source === "KM" ? quoteHow(qv) : undefined}
                        onChange={(e) => set((s) => ({ ...s, [key]: e.target.value }), setFixed)}
                        className={cn("h-8 w-28 text-right tabular-nums placeholder:italic placeholder:text-muted-foreground/60", own && "font-medium")}
                        onBlur={() => { const n = parseMoney(fixed[key] ?? ""); if (n !== undefined && !Number.isNaN(n)) setFixed((s) => ({ ...s, [key]: showNum(n, "VND") })); }} />
                    </td>
                  );
                })}
              </tr>
            ))}
            {shownRoutes.length === 0 && (
              <tr><td colSpan={3 + shownVehicles.length} className="px-3 py-6 text-center text-muted-foreground">Không có tuyến nào. Bỏ “Chỉ tuyến có giá” hoặc đổi miền để nhập giá.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
