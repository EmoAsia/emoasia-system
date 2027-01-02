"use client";

import { useEffect, useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { commonNationalities } from "@/app/actions/nationality";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { COUNTRIES, countryMatchScore, normalizeNationality } from "@/lib/domain/countries";
import { cn } from "@/lib/utils";

// Danh sách hay gặp: lấy 1 lần cho cả phiên
let commonCache: Promise<string[]> | undefined;

/**
 * Ô chọn quốc tịch (tên tiếng Anh chuẩn). Tìm theo tên tiếng Anh / tiếng Việt / cách gọi khác, gõ không dấu được.
 * Gửi đi qua input ẩn `name`. Giá trị cũ là chữ tự do → tự đổi về tên chuẩn nếu nhận ra.
 */
export function NationalitySelect({ id, name = "nationality", defaultValue, onChange, className }: { id: string; name?: string; defaultValue?: string | null; onChange?: (v: string) => void; className?: string }) {
  const [value, setValue] = useState(() => normalizeNationality(defaultValue) ?? "");
  const [open, setOpen] = useState(false);
  const [common, setCommon] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (!open) return;
    commonCache ??= commonNationalities().catch(() => []);
    commonCache.then(setCommon);
  }, [open]);
  const pick = (v: string) => {
    setValue(v);
    onChange?.(v);
    setOpen(false);
    setSearch("");
  };
  const item = (c: (typeof COUNTRIES)[number], key: string) => (
    <CommandItem key={key} value={`${key} ${c.name}`} keywords={c.aliases} onSelect={() => pick(c.name)}>
      <Check className={cn("size-4", value === c.name ? "opacity-100" : "opacity-0")} />
      <span className="flex-1">{c.name}</span>
      {c.vi && <span className="text-xs text-muted-foreground">{c.vi}</span>}
    </CommandItem>
  );
  // Tự lọc + xếp theo độ khớp (trùng hẳn > bắt đầu bằng > một từ bắt đầu bằng > chứa)
  const results = search.trim()
    ? COUNTRIES.map((c) => ({ c, s: countryMatchScore(c, search) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.c)
    : COUNTRIES;
  const commonCountries = common.map((n) => COUNTRIES.find((c) => c.name === n)).filter((c): c is (typeof COUNTRIES)[number] => !!c);
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <div className="flex gap-1">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} className={cn("h-9 min-w-0 flex-1 justify-between px-3 font-normal", className)}>
              <span className={cn("truncate", !value && "text-muted-foreground")}>{value || "Chọn quốc tịch"}</span>
              <ChevronsUpDown className="opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-0" align="start">
            <Command shouldFilter={false}>
              <CommandInput placeholder="Tìm: Úc, USA, Philippines…" value={search} onValueChange={setSearch} />
              <CommandList className="max-h-72">
                <CommandEmpty>Không tìm thấy.</CommandEmpty>
                {commonCountries.length > 0 && !search.trim() && <CommandGroup heading="Hay gặp">{commonCountries.map((c) => item(c, `common-${c.code}`))}</CommandGroup>}
                {results.length > 0 && <CommandGroup heading={search.trim() ? "Kết quả" : "Tất cả"}>{results.map((c) => item(c, c.code))}</CommandGroup>}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {value && (
          <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0" aria-label="Bỏ chọn quốc tịch" onClick={() => pick("")}>
            <X />
          </Button>
        )}
      </div>
    </>
  );
}
