"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Search, UserPlus } from "lucide-react";
import { findCustomers } from "@/app/actions/requests";
import type { CustomerOption } from "@/lib/data/customers";
import { CustomerKindBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { customerHistory } from "@/lib/domain/customer";
import { cn } from "@/lib/utils";

export type { CustomerOption };

/** Đang chọn: khách có sẵn | khách mới (tạo hồ sơ khi lưu) | chưa chọn (app tự ghép theo SĐT / email) */
export type CustomerPick = { kind: "existing"; customer: CustomerOption } | { kind: "new"; name?: string } | { kind: "none" };

const initials = (name: string) =>
  name
    .replace(/^(mr|mrs|ms|miss|dr)\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

const contactOf = (c: CustomerOption) => [c.phone, c.email].filter(Boolean).join(" · ") || "Chưa có liên hệ";

/**
 * Ô chọn khách hàng cho form tạo request / booking: tìm theo tên / SĐT / email, gửi `customerId` qua input ẩn.
 * Chọn khách → form điền sẵn thông tin (qua `onChange`).
 */
export function CustomerPicker({
  id,
  value,
  onChange,
  name = "customerId",
  newHint = "tạo hồ sơ khách khi lưu",
  allowNew = true,
  excludeId,
  trigger,
}: {
  id: string;
  value: CustomerPick;
  onChange: (v: CustomerPick) => void;
  name?: string;
  newHint?: string;
  /** Có lựa chọn "Khách mới" */
  allowNew?: boolean;
  /** Ẩn khách này khỏi kết quả (vd. khách đang gắn) */
  excludeId?: string;
  /** Nút mở ô tìm khi chưa chọn khách, thay ô rộng (form hẹp: đặt cạnh ô Tên khách) */
  trigger?: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<CustomerOption[]>([]);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const q = search.trim();
    const n = ++seq.current;
    if (q.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      const r = await findCustomers(q).catch(() => []);
      if (n !== seq.current) return;
      setResults(excludeId ? r.filter((c) => c.id !== excludeId) : r);
      setLoading(false);
    }, 250);
    return () => clearTimeout(t);
  }, [search, excludeId]);

  const pick = (v: CustomerPick) => {
    onChange(v);
    setOpen(false);
    setSearch("");
  };

  if (value.kind === "existing") {
    const c = value.customer;
    return (
      <div className="flex w-full min-w-0 items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
        <input type="hidden" name={name} value={c.id} />
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground" aria-hidden>
          {initials(c.name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <b className="truncate text-sm">{c.name}</b>
            <CustomerKindBadge kind={c.kind} />
            <span className="text-xs text-muted-foreground">{customerHistory(c)}</span>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {contactOf(c)}
            {c.nationality && ` · ${c.nationality}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1 max-sm:flex-col">
          <Button asChild type="button" variant="ghost" size="sm">
            <Link href={`/customers/${c.id}`} target="_blank">Hồ sơ</Link>
          </Button>
          <Button id={id} type="button" variant="outline" size="sm" aria-label="Đổi khách hàng" onClick={() => onChange({ kind: "none" })}>
            Đổi
          </Button>
        </div>
      </div>
    );
  }

  if (value.kind === "new") {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed px-3 py-2 text-sm">
        <input type="hidden" name="newCustomer" value="1" />
        <span className="flex-1">
          <b>Khách mới</b> — {newHint}
        </span>
        <Button id={id} type="button" variant="outline" size="sm" aria-label="Chọn khách có sẵn" onClick={() => onChange({ kind: "none" })}>
          Chọn khách có sẵn
        </Button>
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {trigger ?? <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} className="h-9 w-full justify-start px-3 font-normal text-muted-foreground">
          <Search className="opacity-60" /> <span className="truncate">Tìm khách: tên, SĐT, email…</span>
        </Button>}
      </PopoverTrigger>
      <PopoverContent className="w-[min(32rem,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Tên, SĐT hoặc email…" value={search} onValueChange={setSearch} />
          <CommandList className="max-h-80">
            {loading ? <p className="px-3 py-3 text-sm text-muted-foreground">Đang tìm…</p> : search.trim().length >= 2 && results.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">Không thấy khách nào khớp.</p>}
            {!loading && results.length > 0 && (
              <CommandGroup heading="Khách hàng">
                {results.map((c) => (
                  <CommandItem key={c.id} value={c.id} onSelect={() => pick({ kind: "existing", customer: c })} className="gap-3">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden>
                      {initials(c.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{c.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{contactOf(c)}</span>
                    </span>
                    <span className="shrink-0 text-right text-xs text-muted-foreground">
                      {c.nationality || "—"}
                      <br />
                      {customerHistory(c)}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {/* Đang tìm thì chưa có dòng Khách mới: gõ tên rồi Enter ngay là tạo trùng hồ sơ */}
            {allowNew && !loading && (
              <CommandGroup className={cn(results.length > 0 && "border-t")}>
                <CommandItem value="__new" onSelect={() => pick({ kind: "new", name: search.trim() || undefined })} className="font-medium text-primary">
                  <UserPlus /> Khách mới{search.trim() ? `: ${search.trim()}` : ""}
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
