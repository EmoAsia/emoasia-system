"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cabinUnit } from "@/lib/domain/cabin-price";
import type { Product } from "@/lib/domain/catalog";
import type { ProductGroup } from "@/lib/domain/quote-auto";
import { matchSearch } from "@/lib/domain/tick-grid";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

const MAX = 60;
/** "14.000.000 / cabin 2 khách": tàu này bán theo cabin, tàu kia theo khách nên giá phải kèm đơn vị mới so được */
const priced = (p: Product, c: number) => [money(c), cabinUnit(p)].filter(Boolean).join(" / ");
type Hit = { g: ProductGroup; p?: Product; label?: string; other: boolean };

/**
 * Ô chọn khách sạn / tàu (hoặc dịch vụ): gõ tên / viết tắt → mỗi khách sạn 1 dòng, hạng phòng chọn ở ô bên cạnh (`RoomSelect`).
 * Gõ cả tên lẫn hạng phòng ("hoa sen deluxe") → chọn thẳng hạng phòng.
 */
export function OptionCombo({ options, elsewhere = [], elsewhereLabel = "nơi khác", current, currentKey, placeholder, ariaLabel, disabled, missing, noun = "hạng", priceOf, onPick, onPickGroup, onManual }: {
  options: ProductGroup[];
  /** Chỉ hiện khi gõ tìm (hoặc khi `options` rỗng) */
  elsewhere?: ProductGroup[];
  elsewhereLabel?: string;
  current?: string;
  currentKey?: string;
  placeholder: string;
  ariaLabel: string;
  disabled?: boolean;
  missing?: boolean;
  /** Đơn vị đếm trong khách sạn / tàu ("hạng" phòng, "loại" cabin) */
  noun?: string;
  priceOf?: (p: Product) => number | undefined;
  onPick: (p: Product) => void;
  /** Chọn khách sạn / tàu có nhiều hạng phòng (chưa chọn hạng) */
  onPickGroup: (g: ProductGroup) => void;
  onManual?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const { hits, more } = useMemo(() => {
    if (!open) return { hits: [] as Hit[], more: 0 };
    const find = (gs: ProductGroup[], other: boolean) => gs.flatMap((g): Hit[] => {
      const star = g.options[0]?.product.supplierStar;
      if (!q.trim() || matchSearch(q, g.name, star ? `${star} sao` : "")) return [{ g, other }];
      // Có từ khớp hạng phòng → hiện thẳng hạng phòng
      if (g.options.length < 2) return [];
      return g.options.filter((o) => matchSearch(q, g.name, o.label)).map((o) => ({ g, p: o.product, label: o.label, other }));
    });
    const all = [...find(options, false), ...(q.trim() || !options.length ? find(elsewhere, true) : [])];
    return { hits: all.slice(0, MAX), more: all.length - MAX };
  }, [open, q, options, elsewhere]);
  const done = (fn: () => void) => { setOpen(false); setQ(""); fn(); };
  const from = (g: ProductGroup) => {
    const cs = g.options.flatMap((o) => { const c = priceOf?.(o.product); return c === undefined ? [] : [{ p: o.product, c }]; });
    if (!cs.length) return "chưa có giá";
    // Rẻ nhất tính trên một khách: giá / khách không được đứng dưới giá cả cabin
    const each = (x: (typeof cs)[number]) => x.c / Math.max(1, x.p.perPax ?? 1);
    const low = cs.reduce((a, b) => (each(b) < each(a) ? b : a));
    return `${g.options.length > 1 ? "từ " : ""}${priced(low.p, low.c)}`;
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} aria-label={ariaLabel} title={current}
          className={cn("flex h-7 w-full min-w-0 items-center gap-1 rounded-md border px-1.5 text-left text-xs font-medium disabled:opacity-70",
            missing ? "border-dashed border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100" : current ? "bg-card text-foreground" : "border-dashed text-muted-foreground")}>
          <span className="min-w-0 flex-1 truncate">{current || placeholder}</span>
          <ChevronDown className="size-3.5 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[26rem] max-w-[92vw] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Gõ tên, viết tắt, hạng phòng, số sao…" value={q} onValueChange={setQ} />
          <CommandList className="max-h-80">
            <CommandGroup>
              {hits.map(({ g, p, label, other }) => {
                const star = g.options[0]?.product.supplierStar;
                const c = p ? priceOf?.(p) : undefined;
                return (
                  <CommandItem key={`${g.key}|${p?.id ?? ""}`} value={`${g.key}|${p?.id ?? ""}`} onSelect={() => done(() => (p ? onPick(p) : g.options.length === 1 ? onPick(g.options[0].product) : onPickGroup(g)))}
                    className={cn(g.key === currentKey && "font-semibold")}>
                    <span className="min-w-0 flex-1 truncate">
                      {g.name}{p && <b> · {label}</b>}
                      <span className="text-xs font-normal text-muted-foreground">{star ? ` · ${star}★` : ""}{!p && g.options.length > 1 ? ` · ${g.options.length} ${noun}` : ""}{other ? ` · ${elsewhereLabel}` : ""}</span>
                    </span>
                    {priceOf && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{p ? (c === undefined ? "chưa có giá" : priced(p, c)) : from(g)}</span>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {hits.length === 0 && <p className="p-3 text-sm text-muted-foreground">Không có trong danh mục.</p>}
            {more > 0 && <p className="px-3 py-2 text-xs text-muted-foreground">Còn {more} dòng, gõ thêm để thu hẹp</p>}
            {onManual && <CommandGroup><CommandItem value="__manual" onSelect={() => done(onManual)}>+ Nhập tay (chưa có trong danh mục)</CommandItem></CommandGroup>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Ô hạng phòng / loại cabin của khách sạn / tàu đã chọn; chưa chọn → nền vàng, chưa tính tiền */
export function RoomSelect({ group, value, noun, optional, disabled, priceOf, onPick }: {
  group: ProductGroup;
  value?: string | null;
  /** "hạng phòng" / "loại cabin" */
  noun: string;
  /** Dịch vụ chưa dùng: chưa chọn không phải là thiếu */
  optional?: boolean;
  disabled?: boolean;
  priceOf?: (p: Product) => number | undefined;
  onPick: (p: Product) => void;
}) {
  const has = group.options.some((o) => o.product.id === value);
  return (
    <select aria-label={`Chọn ${noun} ${group.name}`} value={has ? value! : ""} disabled={disabled}
      onChange={(e) => { const o = group.options.find((x) => x.product.id === e.target.value); if (o) onPick(o.product); }}
      className={cn("h-7 w-full rounded-md border px-1.5 text-xs font-medium disabled:opacity-70", has ? "bg-card" : optional ? "h-6 bg-card font-normal text-muted-foreground" : "border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100")}>
      {!has && <option value="">Chọn {noun}{optional ? ` (${group.options.length})` : "…"}</option>}
      {group.options.map((o) => { const c = priceOf?.(o.product); return <option key={o.product.id} value={o.product.id}>{o.label || o.product.name}{priceOf ? ` — ${c === undefined ? "chưa có giá" : priced(o.product, c)}` : ""}</option>; })}
    </select>
  );
}
