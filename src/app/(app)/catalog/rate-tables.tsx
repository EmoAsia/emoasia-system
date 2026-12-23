"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { foldText } from "@/lib/domain/catalog-grid";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import { cn } from "@/lib/utils";

/** Tên dịch vụ của các tab khác — báo "Cũng có ở tab khác" khi tìm */
export interface TabNames { key: string; label: string; names: string[] }

const PAGE = 60;
const terms = (q: string) => foldText(q).split(/\s+/).filter(Boolean);
const hit = (folded: string, ts: string[]) => ts.every((t) => folded.includes(t));

export function OtherTabs({ q, others, base = "/catalog" }: { q: string; others: TabNames[]; base?: string }) {
  const found = useMemo(() => {
    const ts = terms(q);
    if (ts.join("").length < 2) return [];
    return others.map((o) => ({ ...o, n: o.names.filter((x) => hit(foldText(x), ts)).length })).filter((o) => o.n > 0);
  }, [q, others]);
  if (!found.length) return null;
  return (
    <p className="text-sm text-muted-foreground">
      Cũng có ở:{" "}
      {found.map((o, i) => <span key={o.key}>{i > 0 && " · "}<Link href={`${base}?tab=${o.key}&q=${encodeURIComponent(q)}`} className="font-medium text-primary hover:underline">{o.label} ({o.n})</Link></span>)}
    </p>
  );
}

const sel = "h-9 rounded-md border bg-card px-2 text-sm";
function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: (readonly [string, string])[] }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={sel}>
      <option value="">{label}: tất cả</option>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}
function SearchBox({ q, setQ, placeholder }: { q: string; setQ: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative min-w-56 flex-1 sm:max-w-sm">
      <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
      <Input aria-label={placeholder} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className="h-9 bg-card pl-8" />
    </div>
  );
}

// ---------------- Khách sạn / du thuyền: nhóm theo tên ----------------

export interface RoomGroup {
  /** Loại phòng đầu tiên — mở trang dịch vụ */
  id: string;
  name: string;
  city: string;
  region: string;
  star: string;
  supplierId: string;
  /** NCC khi tên khác tên khách sạn / tàu */
  supplier: string;
  from: string;
  active: boolean;
}
export interface RoomRow {
  id: string;
  /** Vị trí trong danh sách nhóm */
  g: number;
  label: string;
  normal: string;
  /** Giá cuối tuần (khi khác giá thường) */
  weekend: string;
  peak: string;
  tet: string;
  /** Kỳ áp dụng của giá thường */
  period: string;
  more: number;
  warn: boolean;
  active: boolean;
}

export function RoomRatesTable({ groups: pg, rooms: pr, noun, room, others, initialQ, supplierHref }: {
  groups: PackedRows<RoomGroup>;
  rooms: PackedRows<RoomRow>;
  /** "khách sạn" / "tàu" */
  noun: string;
  /** "loại phòng" / "loại cabin" */
  room: string;
  others: TabNames[];
  initialQ?: string;
  supplierHref?: boolean;
}) {
  const [q, setQ] = useState(initialQ ?? "");
  const [city, setCity] = useState("");
  const [star, setStar] = useState("");
  const [status, setStatus] = useState("on");
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const [allOpen, setAllOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const data = useMemo(() => {
    const gs = unpackRows(pg).map((g) => ({ ...g, text: foldText(`${g.name} ${g.city} ${g.supplier} ${g.star ? `${g.star} sao` : ""}`), rooms: [] as (RoomRow & { text: string })[] }));
    for (const r of unpackRows(pr)) gs[r.g].rooms.push({ ...r, text: foldText(r.label) });
    return gs;
  }, [pg, pr]);
  const cities = useMemo(() => [...new Set(data.map((g) => g.city).filter(Boolean))].sort(), [data]);
  const stars = useMemo(() => [...new Set(data.map((g) => g.star).filter(Boolean))].sort(), [data]);
  const rows = useMemo(() => {
    const ts = terms(q);
    return data.map((g, i) => ({ g, i })).flatMap(({ g, i }) => {
      if (city && (city === "_" ? g.city : g.city !== city)) return [];
      if (star && g.star !== star) return [];
      const live = g.rooms.filter((r) => (status === "" ? true : status === "off" ? !r.active : r.active));
      if (!live.length) return [];
      if (!ts.length) return [{ g, i, rooms: live, byRoom: false }];
      // Từ khớp tên khách sạn → hiện hết phòng; còn từ khớp loại phòng → chỉ phòng khớp, tự mở nhóm
      const rest = ts.filter((t) => !g.text.includes(t));
      if (!rest.length) return [{ g, i, rooms: live, byRoom: false }];
      const found = live.filter((r) => rest.every((t) => r.text.includes(t)));
      return found.length ? [{ g, i, rooms: found, byRoom: true }] : [];
    });
  }, [data, q, city, star, status]);
  const roomCount = rows.reduce((t, r) => t + r.rooms.length, 0);
  const isOpen = (i: number, byRoom: boolean) => (allOpen || byRoom ? !closed.has(i) : open.has(i));
  const flip = (i: number, byRoom: boolean) => {
    const set = allOpen || byRoom ? setClosed : setOpen;
    set((s) => { const x = new Set(s); if (x.has(i)) x.delete(i); else x.add(i); return x; });
  };
  const search = (v: string) => { setQ(v); setLimit(PAGE); setClosed(new Set()); };
  const price = (v: string) => (v ? <span className="tabular-nums">{v}</span> : <span className="text-muted-foreground">—</span>);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox q={q} setQ={search} placeholder={`Tìm ${noun}, ${room}…`} />
        <Filter label="Thành phố" value={city} onChange={setCity} options={[...cities.map((c) => [c, c] as const), ["_", "Chưa gắn thành phố"]]} />
        {stars.length > 0 && <Filter label="Hạng sao" value={star} onChange={setStar} options={stars.map((x) => [x, `${x} sao`] as const)} />}
        <Filter label="Trạng thái" value={status} onChange={setStatus} options={[["on", "Đang dùng"], ["off", "Ngưng"]]} />
        <Button variant="outline" size="sm" className="ml-auto h-9" onClick={() => { setAllOpen(!allOpen); setOpen(new Set()); setClosed(new Set()); }}>{allOpen ? "Thu hết" : "Mở hết"}</Button>
      </div>
      <OtherTabs q={q} others={others} />
      <p className="text-sm text-muted-foreground"><b className="font-semibold text-foreground">{rows.length}</b> {noun} · {roomCount} {room}</p>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[50rem] text-sm">
          <thead className="border-b text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">{noun[0].toUpperCase() + noun.slice(1)} · {room}</th>
              <th className="w-40 px-3 py-2 text-left font-medium">Thành phố</th>
              <th className="w-36 px-3 py-2 text-right font-medium">Thường</th>
              <th className="w-32 px-3 py-2 text-right font-medium">Cao điểm</th>
              <th className="w-32 px-3 py-2 text-right font-medium">Tết</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map(({ g, i, rooms, byRoom }) => {
              const on = isOpen(i, byRoom);
              return [
                <tr key={`g-${g.id}`} className="border-t bg-muted/30">
                  <td className="px-3 py-2">
                    <button type="button" aria-expanded={on} onClick={() => flip(i, byRoom)} className="flex w-full items-center gap-1.5 text-left">
                      {on ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
                      <span className="font-medium">{g.name}</span>
                      {g.star && <span className="text-xs text-muted-foreground">{g.star}★</span>}
                      {!g.active && <ToneBadge t="gray">Ngưng</ToneBadge>}
                      <span className="text-xs text-muted-foreground">{rooms.length} {room}</span>
                    </button>
                    {g.supplier && <div className="pl-5.5 text-xs text-muted-foreground">NCC: {supplierHref && g.supplierId ? <Link href={`/suppliers/${g.supplierId}`} className="hover:underline">{g.supplier}</Link> : g.supplier}</div>}
                  </td>
                  <td className="px-3 py-2">{g.city || <span className="text-amber-700 dark:text-amber-300">Chưa gắn</span>}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{g.from ? <span className="tabular-nums"><span className="text-xs text-muted-foreground">từ </span>{g.from}</span> : <span className="text-muted-foreground">chưa có giá</span>}</td>
                  <td /><td className="px-3 py-2 text-right"><Link href={`/catalog/${g.id}`} className="text-xs font-medium text-primary hover:underline">Mở</Link></td>
                </tr>,
                ...(on ? rooms.map((r) => (
                  <tr key={r.id} className={cn("border-t", !r.active && "opacity-60")}>
                    <td className="py-1.5 pr-3 pl-9">
                      <Link href={`/catalog/${r.id}`} className="hover:underline">{r.label || g.name}</Link>
                      {!r.active && <ToneBadge t="gray" className="ml-2">Ngưng</ToneBadge>}
                      {r.warn && <ToneBadge t="amber" className="ml-2">Cần rà</ToneBadge>}
                    </td>
                    <td className="px-3 py-1.5 text-xs text-muted-foreground">{r.period}{r.more > 0 && <span title="Kỳ sau có giá khác, mở loại phòng để xem"> · còn {r.more} mức</span>}</td>
                    <td className="px-3 py-1.5 text-right">{price(r.normal)}{r.weekend && <div className="text-[11px] text-muted-foreground tabular-nums">cuối tuần {r.weekend}</div>}</td>
                    <td className="px-3 py-1.5 text-right">{price(r.peak)}</td>
                    <td className="px-3 py-1.5 text-right">{price(r.tet)}</td>
                  </tr>
                )) : []),
              ];
            })}
            {rows.length === 0 && <tr><td colSpan={5} className="px-3 py-10 text-center text-muted-foreground">Không có {noun} phù hợp</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length > limit && <div className="text-center"><Button variant="outline" size="sm" onClick={() => setLimit(limit + PAGE * 2)}>Hiện thêm ({rows.length - limit} {noun})</Button></div>}
    </div>
  );
}

// ---------------- Xe: mỗi tuyến 1 dòng, cột theo số chỗ ----------------

export const SEAT_COLS = [7, 16, 29, 35, 45] as const;
export interface RouteRateRow {
  id: string;
  name: string;
  region: string;
  km: number | null;
  /** Giá theo SEAT_COLS */
  s7: string; s16: string; s29: string; s35: string; s45: string;
  /** Loại xe khác (limousine, 4 chỗ…) */
  other: string;
  per: string;
  auto: boolean;
}

export function RouteRatesTable({ rows: packed, others, initialQ }: { rows: PackedRows<RouteRateRow>; others: TabNames[]; initialQ?: string }) {
  const [q, setQ] = useState(initialQ ?? "");
  const [region, setRegion] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const all = useMemo(() => unpackRows(packed).map((r) => ({ ...r, text: foldText(`${r.name} ${r.region} ${r.other}`) })), [packed]);
  const regions = useMemo(() => [...new Set(all.map((r) => r.region).filter(Boolean))], [all]);
  const ts = terms(q);
  const rows = all.filter((r) => (!region || r.region === region) && hit(r.text, ts));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox q={q} setQ={(v) => { setQ(v); setLimit(PAGE); }} placeholder="Tìm tuyến xe…" />
        <Filter label="Vùng" value={region} onChange={setRegion} options={regions.map((r) => [r, r] as const)} />
      </div>
      <OtherTabs q={q} others={others} />
      <p className="text-sm text-muted-foreground"><b className="font-semibold text-foreground">{rows.length}</b> tuyến</p>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="border-b text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Tuyến</th>
              <th className="w-20 px-2 py-2 text-right font-medium">Km</th>
              {SEAT_COLS.map((s) => <th key={s} className="w-28 px-2 py-2 text-right font-medium">{s} chỗ</th>)}
              <th className="w-44 px-3 py-2 text-left font-medium">Loại khác</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((r) => (
              <tr key={r.id} className="border-t hover:bg-muted/40">
                <td className="px-3 py-2"><Link href={`/catalog/${r.id}`} className="font-medium hover:underline">{r.name}</Link><div className="text-xs text-muted-foreground">{[r.region, r.per, r.auto ? "" : "giá nhập tay"].filter(Boolean).join(" · ")}</div></td>
                <td className="px-2 py-2 text-right tabular-nums">{r.km ?? <span className="text-muted-foreground">—</span>}</td>
                {[r.s7, r.s16, r.s29, r.s35, r.s45].map((v, i) => <td key={i} className="px-2 py-2 text-right whitespace-nowrap tabular-nums">{v || <span className="text-muted-foreground">—</span>}</td>)}
                <td className="px-3 py-2 text-xs text-muted-foreground" title={r.other}><span className="line-clamp-2">{r.other}</span></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="px-3 py-10 text-center text-muted-foreground">Không có tuyến phù hợp</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length > limit && <div className="text-center"><Button variant="outline" size="sm" onClick={() => setLimit(limit + PAGE * 2)}>Hiện thêm ({rows.length - limit} tuyến)</Button></div>}
    </div>
  );
}
