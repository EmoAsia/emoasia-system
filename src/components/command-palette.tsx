"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CornerDownLeft, MapPinned, Search, UserRound } from "lucide-react";
import { searchIndex, type SearchItem } from "@/app/actions/search";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { SidebarMenuButton } from "@/components/ui/sidebar";

export interface PaletteNav {
  href: string;
  label: string;
}

/** Bỏ dấu tiếng Việt để gõ "nguyen" vẫn ra "Nguyễn" */
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();

function match(items: SearchItem[], q: string, limit: number): SearchItem[] {
  const tokens = fold(q).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return items.slice(0, limit);
  const digits = q.replace(/\D/g, "");
  const out: SearchItem[] = [];
  for (const it of items) {
    const hay = fold(`${it.title} ${it.hay}`);
    const ok =
      tokens.every((t) => hay.includes(t)) ||
      (digits.length >= 4 && it.hay.replace(/\D/g, "").includes(digits));
    if (ok) out.push(it);
    if (out.length >= limit) break;
  }
  return out;
}

/** Thao tác nhanh trong ⌘K (giao diện mới): gõ tên thao tác → chạy */
export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  run: () => void;
}

export function CommandPalette({ nav, variant = "sidebar", actions = [] }: { nav: PaletteNav[]; variant?: "sidebar" | "bar"; actions?: PaletteAction[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [index, setIndex] = useState<{
    trips: SearchItem[];
    customers: SearchItem[];
  } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Nạp chỉ mục mỗi lần mở (dữ liệu mới nhất, đúng quyền)
  useEffect(() => {
    if (!open) return;
    let alive = true;
    searchIndex().then((x) => alive && setIndex(x));
    return () => {
      alive = false;
    };
  }, [open]);

  const go = useCallback(
    (href: string) => {
      setOpen(false);
      setQ("");
      router.push(href);
    },
    [router],
  );

  const trips = useMemo(
    () => (index ? match(index.trips, q, q ? 8 : 5) : []),
    [index, q],
  );
  const customers = useMemo(
    () => (index && q ? match(index.customers, q, 5) : []),
    [index, q],
  );
  const acts = useMemo(
    () => actions.filter((a) => !q || fold(`${a.label} ${a.keywords ?? ""}`).includes(fold(q.split(/\s+/)[0] ?? ""))),
    [actions, q],
  );
  const pages = useMemo(
    () => nav.filter((n) => !q || fold(n.label).includes(fold(q))),
    [nav, q],
  );

  return (
    <>
      {variant === "bar" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex h-9 w-full min-w-0 items-center gap-2 rounded-lg border bg-muted/60 px-3 text-sm text-muted-foreground transition-colors hover:bg-muted"
        >
          <Search className="size-4 shrink-0" />
          <span className="truncate">Tìm booking, request, khách, mã EA26-…</span>
          <kbd className="ml-auto hidden rounded border bg-background px-1.5 font-mono text-[10px] sm:inline">Ctrl K</kbd>
        </button>
      ) : (
        <SidebarMenuButton
          tooltip="Tìm nhanh (Ctrl+K)"
          onClick={() => setOpen(true)}
          className="text-muted-foreground"
        >
          <Search />
          <span>Tìm nhanh…</span>
          <kbd className="ml-auto rounded border bg-muted px-1.5 font-mono text-[10px]">
            Ctrl K
          </kbd>
        </SidebarMenuButton>
      )}
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="Tìm nhanh"
        description="Tìm chuyến đi, khách hàng, trang"
      >
        {/* Tự lọc (bỏ dấu, theo SĐT) thay cho bộ lọc mặc định của cmdk */}
        <Command shouldFilter={false}>
          <CommandInput
            value={q}
            onValueChange={setQ}
            placeholder="Tên khách, số booking, code tour, SĐT, email…"
          />
          <CommandList className="max-h-[60vh]">
            <CommandEmpty>
              {index ? "Không tìm thấy" : "Đang tải…"}
            </CommandEmpty>
            {acts.length > 0 && (
              <CommandGroup heading="Thao tác">
                {acts.map((a) => (
                  <CommandItem key={a.id} value={`act-${a.id}`} onSelect={() => { setOpen(false); setQ(""); a.run(); }}>
                    <div className="min-w-0">
                      <div className="truncate">{a.label}</div>
                      {a.hint && <div className="truncate text-xs text-muted-foreground">{a.hint}</div>}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {trips.length > 0 && (
              <CommandGroup heading={q ? "Chuyến đi" : "Chuyến đi gần đây"}>
                {trips.map((t) => (
                  <CommandItem
                    key={t.id}
                    value={`trip-${t.id}`}
                    onSelect={() => go(t.href)}
                  >
                    <MapPinned />
                    <div className="min-w-0">
                      <div className="truncate">{t.title}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {t.sub}
                      </div>
                    </div>
                    <CommandShortcut>
                      <CornerDownLeft className="size-3" />
                    </CommandShortcut>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {customers.length > 0 && (
              <CommandGroup heading="Khách hàng">
                {customers.map((c) => (
                  <CommandItem
                    key={c.id}
                    value={`cus-${c.id}`}
                    onSelect={() => go(c.href)}
                  >
                    <UserRound />
                    <div className="min-w-0">
                      <div className="truncate">{c.title}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {c.sub}
                      </div>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {pages.length > 0 && (
              <CommandGroup heading="Trang">
                {pages.map((p) => (
                  <CommandItem
                    key={p.href}
                    value={`nav-${p.href}`}
                    onSelect={() => go(p.href)}
                  >
                    {p.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
