"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Product } from "@/lib/domain/catalog";
import { matchSearch } from "@/lib/domain/tick-grid";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

/** `group` = khách sạn / tàu, `label` = loại phòng / cabin */
export interface ComboOption { p: Product; group: string; label: string }

const MAX = 60;

/** Ô chọn khách sạn / tàu: gõ tên, tên viết tắt hoặc loại phòng để tìm; nhóm theo khách sạn */
export function OptionCombo({ options, elsewhere = [], elsewhereLabel = "Nơi khác", current, value, placeholder, ariaLabel, disabled, missing, priceOf, onPick, onManual }: {
  options: ComboOption[];
  /** Chỉ hiện khi gõ tìm (hoặc khi `options` rỗng) */
  elsewhere?: ComboOption[];
  elsewhereLabel?: string;
  /** Chữ đang chọn */
  current?: string;
  value?: string;
  placeholder: string;
  ariaLabel: string;
  disabled?: boolean;
  /** Ô còn thiếu: viền nét đứt vàng */
  missing?: boolean;
  priceOf?: (p: Product) => number | undefined;
  onPick: (p: Product) => void;
  onManual?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    if (!open) return { here: [], other: [], more: 0 };
    const hit = (o: ComboOption) => matchSearch(q, o.group, o.label, o.p.supplierStar ? `${o.p.supplierStar} sao` : "");
    const here = q.trim() ? options.filter(hit) : options;
    const other = q.trim() ? elsewhere.filter(hit) : options.length ? [] : elsewhere;
    const a = here.slice(0, MAX);
    const b = other.slice(0, MAX - a.length);
    return { here: a, other: b, more: here.length + other.length - a.length - b.length };
  }, [open, q, options, elsewhere]);
  const pick = (p: Product) => { setOpen(false); setQ(""); onPick(p); };
  const list = (rows: ComboOption[], prefix: string, suffix = "") => {
    const by = new Map<string, ComboOption[]>();
    for (const o of rows) by.set(o.group, [...(by.get(o.group) ?? []), o]);
    return [...by].map(([g, os]) => (
      <CommandGroup key={prefix + g} heading={`${g}${os[0].p.supplierStar ? ` · ${os[0].p.supplierStar}★` : ""}${suffix}`}>
        {os.map((o) => {
          const c = priceOf?.(o.p);
          return (
            <CommandItem key={o.p.id} value={prefix + o.p.id} onSelect={() => pick(o.p)} className={cn(o.p.id === value && "font-semibold")}>
              <span className="min-w-0 flex-1 truncate">{o.label || g}</span>
              {priceOf && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{c === undefined ? "chưa có giá" : money(c)}</span>}
            </CommandItem>
          );
        })}
      </CommandGroup>
    ));
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} aria-label={ariaLabel} title={current}
          className={cn("flex h-7 w-full min-w-0 items-center gap-1 rounded-md border px-1.5 text-left text-xs font-medium disabled:opacity-70",
            missing ? "border-dashed border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100" : current ? "bg-card" : "border-dashed text-muted-foreground")}>
          <span className="min-w-0 flex-1 truncate">{current || placeholder}</span>
          <ChevronDown className="size-3.5 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[26rem] max-w-[92vw] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Gõ tên, viết tắt, loại phòng, số sao…" value={q} onValueChange={setQ} />
          <CommandList className="max-h-80">
            {list(found.here, "h-")}
            {list(found.other, "o-", ` · ${elsewhereLabel}`)}
            {found.here.length + found.other.length === 0 && <p className="p-3 text-sm text-muted-foreground">Không có trong danh mục.</p>}
            {found.more > 0 && <p className="px-3 py-2 text-xs text-muted-foreground">Còn {found.more} lựa chọn, gõ thêm để thu hẹp</p>}
            {onManual && <CommandGroup><CommandItem value="__manual" onSelect={() => { setOpen(false); setQ(""); onManual(); }}>+ Nhập tay (chưa có trong danh mục)</CommandItem></CommandGroup>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
