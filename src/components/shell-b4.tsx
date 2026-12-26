"use client";

import { ConfirmHost, confirmDialog } from "@/components/confirm-dialog";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Bot, CircleHelp, KeyRound, LogOut, Menu, RotateCcw, Settings } from "lucide-react";
import { ICONS, type NavItem } from "@/components/nav-icons";
import { CommandPalette } from "@/components/command-palette";
import { useCounts } from "@/components/live";
import { NotificationBell } from "@/components/notification-bell";
import { EntityHover } from "@/components/entity-hover";
import { InvoiceSheetHost } from "@/components/invoice-sheet";
import { CreateMenu, QuickActionsProvider, useQuickActions, type QuickPerms } from "@/components/quick-actions";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { resetDemoData, signOut } from "@/app/actions/session";
import { cn } from "@/lib/utils";

export interface ShellSection {
  label: string;
  items: NavItem[];
}
export interface ShellUser {
  name: string;
  email: string;
  roleLabel: string;
  canReset?: boolean;
  impersonating?: boolean;
  aiConnect?: boolean;
}

/** Trang đang mở = href dài nhất khớp đường dẫn */
function useActive(hrefs: string[]) {
  const pathname = usePathname();
  const matches = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  return hrefs.filter(matches).sort((a, b) => b.length - a.length)[0];
}

/**
 * Khung giao diện mới (menu B4, docs/UX-PLAN.md 1.1): thanh ngang 48px (logo · tìm kiếm giữa + Tạo · chuông · cài đặt · avatar)
 * + menu dọc 56px — mỗi trang một icon, nhóm là vạch ngăn; rê chuột chỉ giãn ngang và hiện chữ, không dòng nào đổi chỗ.
 */
export function ShellB4({ sections, gear, personal, user, quick, children }: {
  sections: ShellSection[];
  /** Cài đặt / Quản trị / Nhân sự (menu ⚙) */
  gear: ShellSection[];
  /** Trang của riêng mình (menu avatar) */
  personal: NavItem[];
  user: ShellUser;
  /** Quyền thao tác nhanh (nút Tạo, Ctrl K) */
  quick: QuickPerms;
  children: React.ReactNode;
}) {
  const all = [...sections, ...gear].flatMap((s) => s.items);
  const active = useActive([...all.map((i) => i.href), ...personal.map((i) => i.href)]);
  const nav = all.map((i) => ({ href: i.href, label: i.label }));
  const router = useRouter();
  const [railOpen, setRailOpen] = useState(false);
  // Phím: [ mở / đóng menu dọc; g rồi chữ cái nhảy trang (g d Dashboard, g r Requests, g b Bookings, g p Requests dạng Board, g c Bookings dạng Calendar, g t Thu chi)
  useEffect(() => {
    const G: Record<string, string> = { d: "/", r: "/requests", b: "/bookings", c: "/bookings?view=calendar", t: "/cash", l: "/leads", p: "/requests?view=board" };
    let gAt = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input,textarea,select,[contenteditable=true],[role=dialog],[role=menu]")) return;
      if (e.key === "[") { e.preventDefault(); setRailOpen((x) => !x); return; }
      if (e.key === "Escape") setRailOpen(false);
      if (e.key === "g") { gAt = Date.now(); return; }
      if (gAt && Date.now() - gAt < 1200 && G[e.key] && all.some((i) => i.href === G[e.key].split("?")[0])) { e.preventDefault(); gAt = 0; router.push(G[e.key]); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [all, router]);
  return (
    <QuickActionsProvider perms={quick}>
      <div className="min-h-svh w-full">
        <a href="#main" className="sr-only rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-1.5 focus:left-2 focus:z-50">Tới nội dung</a>
        <TopBar sections={sections} gear={gear} personal={personal} user={user} nav={nav} active={active} />
        <Rail sections={sections} active={active} open={railOpen} onNavigate={() => setRailOpen(false)} />
        <main id="main" tabIndex={-1} className="flex min-h-[calc(100svh-3rem)] min-w-0 flex-col outline-none md:pl-14 print:pl-0">{children}</main>
      </div>
      <EntityHover />
      <InvoiceSheetHost />
      <ConfirmHost />
    </QuickActionsProvider>
  );
}

function TopBar({ sections, gear, personal, user, nav, active }: {
  sections: ShellSection[]; gear: ShellSection[]; personal: NavItem[]; user: ShellUser; nav: { href: string; label: string }[]; active?: string;
}) {
  const { actions } = useQuickActions();
  const initials = user.name.split(" ").slice(-2).map((w) => w[0]).join("").toUpperCase();
  const gearItems = gear.flatMap((g) => g.items);
  const inGear = gearItems.some((it) => it.href === active);
  const badges = useCounts()?.badges, waiting = gearItems.reduce((n, it) => n + (badges?.[it.href] ?? 0), 0);
  return (
    <header className="sticky top-0 z-40 grid h-12 print:hidden grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-b bg-card px-2 md:grid-cols-[1fr_minmax(0,40rem)_1fr] md:px-4 print:hidden">
      <div className="flex items-center gap-1">
        <MobileMenu sections={sections} gear={gear} active={active} />
        <Link href="/" className="flex items-center gap-2 rounded-md px-1 py-1 font-semibold">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">E</span>
          <span className="hidden sm:inline">EmoAsia</span>
        </Link>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1"><CommandPalette nav={nav} actions={actions} /></div>
        <CreateMenu />
      </div>
      <div className="flex items-center justify-end gap-0.5">
        <NotificationBell />
        {gearItems.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className={cn("relative size-8 text-muted-foreground", inGear && "bg-accent text-primary")} aria-label={waiting ? `Cài đặt, ${waiting} việc chờ` : "Cài đặt"}><Settings className="size-[18px]" />{waiting > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-rose-600" />}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {gear.map((g, gi) => (
                <DropdownMenuGroup key={g.label}>
                  {gi > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel className="text-xs text-muted-foreground">{g.label}</DropdownMenuLabel>
                  {g.items.map((it) => {
                    const Icon = ICONS[it.icon];
                    return (
                      <DropdownMenuItem key={it.href} asChild className={cn(active === it.href && "bg-accent")}>
                        <Link href={it.href}><Icon /> <span className="flex-1">{it.label}</span><Badge href={it.href} /></Link>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuGroup>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="ml-1 rounded-full" aria-label={`Tài khoản: ${user.name}`}>
              <Avatar className="size-8"><AvatarFallback className="bg-gold text-[11px] font-semibold text-primary">{initials}</AvatarFallback></Avatar>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel className="font-normal">
              <div className="text-sm font-medium">{user.name}</div>
              <div className="text-xs text-muted-foreground">{user.roleLabel} · {user.email}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {personal.map((it) => {
              const Icon = ICONS[it.icon];
              return <DropdownMenuItem key={it.href} asChild><Link href={it.href}><Icon /> {it.label}</Link></DropdownMenuItem>;
            })}
            {user.aiConnect && <DropdownMenuItem asChild><Link href="/ai-connect"><Bot /> Kết nối AI</Link></DropdownMenuItem>}
            <DropdownMenuItem asChild><Link href="/help"><CircleHelp /> Hướng dẫn nhanh</Link></DropdownMenuItem>
            {!user.impersonating && <DropdownMenuItem asChild><Link href="/account"><KeyRound /> Mật khẩu & thiết bị</Link></DropdownMenuItem>}
            {user.canReset && (
              <DropdownMenuItem onSelect={() => confirmDialog("Xoá toàn bộ dữ liệu và nạp lại dữ liệu mẫu?", "Xoá và nạp lại").then((ok) => { if (ok) resetDemoData(); })}>
                <RotateCcw /> Reset dữ liệu mẫu
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => signOut()}><LogOut /> {user.impersonating ? "Thoát đăng nhập thay" : "Đăng xuất"}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

/** Số chờ xử lý của mục menu, tự cập nhật (`components/live.tsx`) */
function Badge({ href, className }: { href: string; className?: string }) {
  const n = useCounts()?.badges[href] ?? 0;
  return n > 0 ? <span className={cn("min-w-4 rounded-full bg-rose-600 px-1 text-center text-[10px] leading-4 font-semibold text-white tabular-nums", className)}>{n > 99 ? "99+" : n}</span> : null;
}

/** Menu dọc: thu gọn 56px, rê chuột / focus giãn 240px đè lên nội dung — các dòng giữ nguyên vị trí */
function Rail({ sections, active, open, onNavigate }: { sections: ShellSection[]; active?: string; open?: boolean; onNavigate?: () => void }) {
  // Bấm 1 mục → thu menu ngay (dù chuột còn nằm trên menu, link còn giữ focus); rê ra rồi vào lại mới mở tiếp
  const [closed, setClosed] = useState(false);
  useEffect(() => { if (open) setClosed(false); }, [open]);
  return (
    <nav
      aria-label="Menu"
      data-open={(open && !closed) || undefined}
      data-closed={closed || undefined}
      onMouseLeave={() => setClosed(false)}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
        a.blur();
        setClosed(true);
        onNavigate?.();
      }}
      className={cn(
        "group/rail fixed top-12 bottom-0 left-0 z-[35] hidden w-14 flex-col overflow-x-hidden overflow-y-auto border-r bg-card px-2 py-2 md:flex print:hidden",
        "transition-[width,box-shadow] delay-300 duration-150 ease-out motion-reduce:transition-none",
        "hover:w-60 hover:shadow-[16px_0_40px_-18px_rgb(0_0_0/0.3)] hover:delay-200 focus-within:w-60 focus-within:shadow-[16px_0_40px_-18px_rgb(0_0_0/0.3)] focus-within:delay-0",
        "data-[open]:w-60 data-[open]:shadow-[16px_0_40px_-18px_rgb(0_0_0/0.3)] data-[open]:delay-0",
        "data-[closed]:w-14! data-[closed]:shadow-none! data-[closed]:delay-0!",
      )}
    >
      {sections.map((s, si) => (
        <div key={s.label || si} className="flex flex-col">
          {si > 0 && (
            <div className="relative mt-1 flex h-5 shrink-0 items-center">
              <span className="ml-2 block w-6 border-t transition-opacity group-hover/rail:opacity-0 group-focus-within/rail:opacity-0 group-data-[open]/rail:opacity-0 group-data-[closed]/rail:opacity-100!" />
              <span className="absolute left-2.5 text-[10.5px] font-semibold tracking-wide whitespace-nowrap text-muted-foreground uppercase opacity-0 transition-opacity group-hover/rail:opacity-100 group-hover/rail:delay-200 group-focus-within/rail:opacity-100 group-data-[open]/rail:opacity-100 group-data-[closed]/rail:opacity-0! group-data-[closed]/rail:delay-0!">{s.label}</span>
            </div>
          )}
          {s.items.map((it) => {
            const Icon = ICONS[it.icon];
            const on = active === it.href;
            return (
              <Link
                key={it.href}
                href={it.href}
                aria-current={on ? "page" : undefined}
                title={it.label}
                className={cn(
                  "flex h-8 shrink-0 items-center gap-2.5 rounded-md text-sm whitespace-nowrap text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                  on && "bg-accent font-semibold text-primary shadow-[inset_3px_0_0_var(--primary)] hover:bg-accent hover:text-primary",
                )}
              >
                <span className="relative grid size-8 shrink-0 place-items-center">
                  <Icon className="size-[18px]" />
                  <Badge href={it.href} className="absolute -top-0.5 -right-0.5 min-w-3.5 text-[9px] leading-3.5" />
                </span>
                <span className="truncate opacity-0 transition-opacity group-hover/rail:opacity-100 group-hover/rail:delay-200 group-focus-within/rail:opacity-100 group-data-[open]/rail:opacity-100 group-data-[closed]/rail:opacity-0! group-data-[closed]/rail:delay-0!">{it.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** Điện thoại: nút ☰ mở ngăn có cùng danh sách menu */
function MobileMenu({ sections, gear, active }: { sections: ShellSection[]; gear: ShellSection[]; active?: string }) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8 md:hidden" aria-label="Mở menu"><Menu /></Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-72 overflow-y-auto p-0">
        <SheetHeader className="border-b px-4 py-3"><SheetTitle>Menu</SheetTitle></SheetHeader>
        <div className="space-y-3 p-2">
          {[...sections, ...gear].map((s, si) => (
            <div key={s.label || si}>
              {s.label && <div className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{s.label}</div>}
              {s.items.map((it) => {
                const Icon = ICONS[it.icon];
                return (
                  <SheetClose key={it.href} asChild>
                    <Link href={it.href} className={cn("flex h-9 items-center gap-3 rounded-md px-2 text-sm hover:bg-muted", active === it.href && "bg-accent font-semibold text-primary")}>
                      <Icon className="size-4" /> <span className="flex-1">{it.label}</span><Badge href={it.href} />
                    </Link>
                  </SheetClose>
                );
              })}
            </div>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
