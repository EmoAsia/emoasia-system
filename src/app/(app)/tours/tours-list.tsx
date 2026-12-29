"use client";

import { CHANNELS, type Channel } from "@/lib/domain/channel";
import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { fold } from "@/lib/search-text";
import { InfoTip } from "@/components/info-tip";
import { ListBox, Pill, Seg } from "@/components/lean";
import { Input } from "@/components/ui/input";
import { moneyShort } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface TourRow {
  id: string;
  name: string;
  code: string;
  /** Nhãn tìm kiếm */
  tags: string;
  active: boolean;
  channels: Channel[];
  cities: string[];
  duration: string;
  isDay: boolean;
  regions: string[];
  regionsLabel: string;
  services: number;
  requests: number;
  quotes: number;
  price?: { usdLo: number; usdHi: number; vndLo: number; vndHi: number; missing: number };
}

type Len = "" | "multi" | "day";
const LENS = [{ id: "", label: "Mọi độ dài" }, { id: "multi", label: "Nhiều ngày" }, { id: "day", label: "½–1 ngày" }] as const;
const range = (a: string, b: string) => (a === b ? a : `${a} – ${b}`);

export function ToursList({ rows, regions, initialRegion, initialLen, summary, priceInfo }: {
  rows: TourRow[];
  regions: { id: string; label: string }[];
  initialRegion: string;
  initialLen: Len;
  summary: string;
  priceInfo: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [region, setRegion] = useState(initialRegion);
  const [len, setLen] = useState<Len>(initialLen);
  const [q, setQ] = useState("");
  const [channel, setChannel] = useState<Channel | "">("");
  const many = CHANNELS.filter((c) => rows.some((x) => x.channels.includes(c)));

  // Giữ bộ lọc trên địa chỉ (link dán lại mở đúng bộ lọc)
  const sync = (r: string, l: Len) => {
    const u = new URLSearchParams();
    if (r) u.set("mien", r);
    if (l) u.set("loai", l);
    const s = u.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const shown = useMemo(() => {
    const terms = fold(q).split(/\s+/).filter(Boolean);
    return rows.filter((x) =>
      (!channel || x.channels.includes(channel)) &&
      (!region || x.regions.includes(region)) &&
      (len === "multi" ? !x.isDay : len === "day" ? x.isDay : true) &&
      terms.every((t) => fold([x.name, x.code, x.tags, ...x.cities].join(" ")).includes(t)),
    );
  }, [rows, region, len, q, channel]);

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{summary}</p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm tour, điểm đến, code…" aria-label="Tìm tour" className="h-8 bg-card pl-8" />
        </div>
        {regions.length > 1 && (
          <Seg label="Lọc theo miền" value={region} onChange={(v) => { setRegion(v); sync(v, len); }} options={[{ id: "", label: "Tất cả" }, ...regions]} className="max-w-full overflow-x-auto" />
        )}
        <Seg label="Lọc theo độ dài" value={len} onChange={(v) => { setLen(v); sync(region, v); }} options={LENS} className="max-w-full overflow-x-auto" />
        {many.length > 1 && <Seg label="Lọc theo kênh bán" value={channel} onChange={setChannel} options={[{ id: "", label: "Mọi kênh" }, ...many.map((c) => ({ id: c, label: c }))]} className="max-w-full overflow-x-auto" />}
      </div>

      <ListBox>
        {shown.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">{rows.length ? "Không có tour khớp bộ lọc." : "Chưa có tour mẫu."}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="max-md:hidden">
              <tr className="border-b text-left text-xs text-muted-foreground [&>th]:px-4 [&>th]:py-2.5 [&>th]:font-medium">
                <th className="w-[44%]">Tour</th>
                <th>Độ dài</th>
                <th className="text-right"><span className="inline-flex items-center gap-1">Giá / khách (2–10 khách)<InfoTip>{priceInfo}</InfoTip></span></th>
                <th>Dùng</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((x) => {
                const p = x.price;
                return (
                  <tr key={x.id} className={cn("relative border-t first:border-t-0 align-top transition-colors hover:bg-muted/40 max-md:flex max-md:flex-wrap max-md:gap-x-3 max-md:px-4 max-md:py-3 md:[&>td]:px-4 md:[&>td]:py-3", !x.active && "opacity-60")}>
                    <td className="min-w-0 max-md:w-full">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Link href={`/tours/${x.id}`} className="font-medium after:absolute after:inset-0 hover:underline">{x.name}</Link>
                        {x.code && <span className="font-mono text-xs text-muted-foreground">{x.code}</span>}
                        {x.services > 0 && <span className="text-xs text-muted-foreground">{x.services} dịch vụ</span>}
                        {x.channels.join() !== "B2C" && <span className="rounded bg-muted px-1.5 text-[11px] leading-[18px] text-muted-foreground">{x.channels.join(" · ")}</span>}
                        {!x.active && <Pill tone="gray">{x.requests + x.quotes > 0 ? "Ngưng dùng" : "Chưa dùng"}</Pill>}
                      </div>
                      {x.cities.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {x.cities.map((c, i) => <span key={i} className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{c}</span>)}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap max-md:order-2">
                      {x.duration}
                      {x.regionsLabel && <div className="text-xs text-muted-foreground max-md:inline max-md:before:content-['_·_']">{x.regionsLabel}</div>}
                    </td>
                    <td className="text-right tabular-nums max-md:order-1 max-md:text-left">
                      {p ? (
                        <>
                          <b className="font-semibold whitespace-nowrap" title={p.missing ? "Có dịch vụ chưa có giá vốn" : undefined}>USD {range(String(p.usdLo), String(p.usdHi))}{p.missing ? " *" : ""}</b>
                          <div className="text-xs whitespace-nowrap text-muted-foreground max-md:hidden">{range(moneyShort(p.vndHi), moneyShort(p.vndLo))}</div>
                        </>
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="whitespace-nowrap max-md:order-4 max-md:w-full max-md:text-xs">
                      {x.requests || x.quotes ? (
                        <>
                          {x.requests > 0 && <span>{x.requests} request</span>}
                          {x.quotes > 0 && <div className="text-xs text-muted-foreground max-md:inline max-md:before:content-['_·_']">{x.quotes} báo giá</div>}
                        </>
                      ) : <span className="text-muted-foreground">chưa dùng</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </ListBox>
    </div>
  );
}
