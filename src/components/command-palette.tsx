"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CornerDownLeft, MapPinned, Search, UserRound } from "lucide-react";
import { searchIndex, type SearchIndex, type SearchItem } from "@/app/actions/search";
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
import { toastActionError } from "@/components/use-run";
import { fold, textMatcher } from "@/lib/search-text";

export interface PaletteNav {
  href: string;
  label: string;
}

function match(items: SearchItem[], q: string, limit: number): SearchItem[] {
  if (!q.trim()) return items.slice(0, limit);
  const ok = textMatcher(q);
  const out: SearchItem[] = [];
  for (const it of items) {
    if (ok(`${it.title} ${it.hay}`)) out.push(it);
    if (out.length >= limit) break;
  }
  return out;
}

/** Hồ sơ người này vừa mở (id trong địa chỉ), nhớ trên trình duyệt */
const RECENT_KEY = "emo:recent";
const OPENED = /^\/(?:requests|bookings|customers|suppliers|tours)\/([0-9a-f-]{36})/;
function readRecent(): string[] {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function writeRecent(ids: string[]) {
  try { window.localStorage.setItem(RECENT_KEY, JSON.stringify(ids)); } catch { /* bộ nhớ trình duyệt bị chặn */ }
}

function Item({ it, icon, onOpen }: { it: SearchItem; icon?: React.ReactNode; onOpen: (href: string) => void }) {
  return (
    <CommandItem value={it.id} onSelect={() => onOpen(it.href)}>
      {icon}
      <div className="min-w-0">
        <div className="truncate">{it.title}</div>
        <div className="truncate text-xs text-muted-foreground">{it.sub}</div>
      </div>
      <CommandShortcut><CornerDownLeft className="size-3" /></CommandShortcut>
    </CommandItem>
  );
}

/** Thao tác nhanh trong ⌘K (giao diện mới): gõ tên thao tác → chạy */
export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  run: () => void;
}

export function CommandPalette({ nav, actions = [] }: { nav: PaletteNav[]; actions?: PaletteAction[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [index, setIndex] = useState<SearchIndex | null>(null);
  const [failed, setFailed] = useState(false);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const pathname = usePathname();
  useEffect(() => {
    const id = OPENED.exec(pathname)?.[1];
    if (id) writeRecent([id, ...readRecent().filter((x) => x !== id)].slice(0, 12));
  }, [pathname]);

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
    setRecentIds(readRecent());
    setFailed(false);
    searchIndex().then((x) => { if (alive) setIndex(x); }, (e) => { if (alive) setFailed(true); toastActionError(e); });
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

  // Chưa gõ gì: hồ sơ vừa mở (chỉ thứ còn quyền xem — lấy từ chỉ mục)
  const recent = useMemo(() => {
    if (!index || q) return [];
    const all = [...index.trips, ...index.customers, ...index.catalog];
    const opened = recentIds.flatMap((id) => all.find((x) => x.id === id || x.href.includes(id)) ?? []);
    return [...new Set(opened)].slice(0, 6);
  }, [index, q, recentIds]);
  const trips = useMemo(
    () => (index && (q || !recent.length) ? match(index.trips, q, q ? 8 : 5) : []),
    [index, q],
  );
  const catalog = useMemo(() => (index && q ? match(index.catalog, q, 6) : []), [index, q]);
  const customers = useMemo(
    () => (index && q ? match(index.customers, q, 5) : []),
    [index, q],
  );
  // Dữ liệu về sau khi hộp đã mở: con trỏ nhảy lại dòng đầu (cmdk giữ dòng đang chọn từ lúc chưa có kết quả)
  const [sel, setSel] = useState("");
  const first = (recent[0] ?? trips[0] ?? customers[0] ?? catalog[0])?.id;
  useEffect(() => { if (first) setSel(first); }, [first, q]);
  const acts = useMemo(
    // Mọi từ đang gõ phải là đầu một từ của thao tác; xếp dưới kết quả tìm nên Enter luôn mở hồ sơ trước
    () => actions.filter((a) => { const ws = fold(`${a.label} ${a.keywords ?? ""}`).split(/\s+/); return fold(q).split(/\s+/).filter(Boolean).every((x) => ws.some((w) => w.startsWith(x))); }),
    [actions, q],
  );
  const pages = useMemo(
    () => nav.filter((n) => !q || fold(n.label).includes(fold(q))),
    [nav, q],
  );

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 w-full min-w-0 items-center gap-2 rounded-lg border bg-muted/60 px-3 text-sm text-muted-foreground transition-colors hover:bg-muted"
      >
        <Search className="size-4 shrink-0" />
        <span className="truncate">Tìm booking, request, khách, mã EA26-…</span>
        <kbd className="ml-auto hidden rounded border bg-card px-1.5 font-mono text-[10px] sm:inline">Ctrl K</kbd>
      </button>
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="Tìm nhanh"
        description="Tìm chuyến đi, khách hàng, nhà cung cấp, tour mẫu, trang"
      >
        {/* Tự lọc (bỏ dấu, theo SĐT) thay cho bộ lọc mặc định của cmdk */}
        <Command shouldFilter={false} value={sel} onValueChange={setSel}>
          <CommandInput
            value={q}
            onValueChange={setQ}
            placeholder="Khách, số booking, invoice, nhà cung cấp…"
          />
          <CommandList className="max-h-[60vh]">
            <CommandEmpty>
              {index ? "Không tìm thấy" : failed ? "Không tải được dữ liệu tìm kiếm" : "Đang tải…"}
            </CommandEmpty>
            {recent.length > 0 && <CommandGroup heading="Mở gần đây">{recent.map((x) => <Item key={x.id} it={x} onOpen={go} />)}</CommandGroup>}
            {trips.length > 0 && <CommandGroup heading={q ? "Chuyến đi" : "Chuyến đi mới nhất"}>{trips.map((x) => <Item key={x.id} it={x} icon={<MapPinned />} onOpen={go} />)}</CommandGroup>}
            {customers.length > 0 && <CommandGroup heading="Khách hàng">{customers.map((x) => <Item key={x.id} it={x} icon={<UserRound />} onOpen={go} />)}</CommandGroup>}
            {catalog.length > 0 && <CommandGroup heading="Danh mục">{catalog.map((x) => <Item key={x.id} it={x} onOpen={go} />)}</CommandGroup>}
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
