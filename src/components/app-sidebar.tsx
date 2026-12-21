"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BadgePercent, Bell, MessageSquareText, KanbanSquare, KeyRound, CircleHelp, Sun, BookOpenCheck, CalendarRange, ClipboardList, Inbox, LayoutDashboard, LogOut, Package, PhoneCall,
  RotateCcw, Settings, Users, Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Banknote, Bot, BookText, ChartColumnBig, ChevronsUpDown, Handshake, LayoutTemplate, Map as MapIcon, CalendarOff, FileText, IdCard, Landmark, LineChart, Plug, Receipt, Scale, ShieldCheck, SlidersHorizontal, ToggleRight, Upload, UserRound } from "lucide-react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarRail,
} from "@/components/ui/sidebar";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { resetDemoData, signOut } from "@/app/actions/session";
import { CommandPalette } from "@/components/command-palette";

export interface NavItem {
  href: string;
  label: string;
  icon: keyof typeof ICONS;
  badge?: number;
  soon?: boolean;
}
export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const ICONS = {
  dashboard: LayoutDashboard,
  inbox: Inbox,
  phone: PhoneCall,
  booking: BookOpenCheck,
  ops: ClipboardList,
  calendar: CalendarRange,
  percent: BadgePercent,
  users: Users,
  settings: Settings,
  package: Package,
  map: MapIcon,
  today: Sun,
  bell: Bell,
  kanban: KanbanSquare,
  message: MessageSquareText,
  wallet: Wallet,
  idcard: IdCard,
  leave: CalendarOff,
  payroll: Banknote,
  receipt: Receipt,
  report: LineChart,
  chart: ChartColumnBig,
  cashbook: BookText,
  scale: Scale,
  invoice: FileText,
  bank: Landmark,
  shield: ShieldCheck,
  toggle: ToggleRight,
  plug: Plug,
  upload: Upload,
  sliders: SlidersHorizontal,
  supplier: Handshake,
  template: LayoutTemplate,
  user: UserRound,
} satisfies Record<string, LucideIcon>;

export function AppSidebar({
  groups,
  user,
}: {
  groups: NavGroup[];
  user: { name: string; email: string; roleLabel: string; canReset?: boolean; demo?: boolean; impersonating?: boolean; aiConnect?: boolean };
}) {
  const pathname = usePathname();
  const hrefs = groups.flatMap((g) => g.items.map((i) => i.href));
  const matches = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  const best = hrefs.filter(matches).sort((a, b) => b.length - a.length)[0];
  const isActive = (href: string) => href === best;
  const initials = user.name
    .split(" ")
    .slice(-2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link href="/">
                <span className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sm font-bold text-sidebar-primary-foreground">E</span>
                <span className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">EmoAsia</span>
                  <span className="truncate text-xs text-sidebar-foreground/70">Travel</span>
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <CommandPalette nav={groups.flatMap((g) => g.items.filter((i) => !i.soon).map((i) => ({ href: i.href, label: i.label })))} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {groups.map((g) => (
          <SidebarGroup key={g.label || "home"}>
            {g.label && <SidebarGroupLabel>{g.label}</SidebarGroupLabel>}
            <SidebarGroupContent>
              <SidebarMenu>
                {g.items.map((it) => {
                  const Icon = ICONS[it.icon];
                  return (
                    <SidebarMenuItem key={it.href}>
                      <SidebarMenuButton asChild isActive={isActive(it.href)} tooltip={it.label} disabled={it.soon}>
                        <Link href={it.soon ? "#" : it.href} aria-disabled={it.soon} className={it.soon ? "opacity-50" : ""}>
                          <Icon />
                          <span>{it.label}</span>
                        </Link>
                      </SidebarMenuButton>
                      {!!it.badge && <SidebarMenuBadge>{it.badge}</SidebarMenuBadge>}
                      {it.soon && <SidebarMenuBadge className="text-[10px]">Sắp có</SidebarMenuBadge>}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground">
                  <Avatar className="size-8 rounded-lg">
                    <AvatarFallback className="rounded-lg">{initials}</AvatarFallback>
                  </Avatar>
                  <span className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-medium">{user.name}</span>
                    <span className="truncate text-xs text-sidebar-foreground/70">{user.roleLabel}</span>
                  </span>
                  <ChevronsUpDown className="ml-auto size-4" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg">
                <DropdownMenuLabel className="font-normal">
                  <div className="text-sm font-medium">{user.name}</div>
                  <div className="text-xs text-muted-foreground">{user.email}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/help">
                    <CircleHelp /> Hướng dẫn nhanh
                  </Link>
                </DropdownMenuItem>
                {!user.impersonating && (
                  <DropdownMenuItem asChild>
                    <Link href="/change-password">
                      <KeyRound /> Đổi mật khẩu
                    </Link>
                  </DropdownMenuItem>
                )}
                {user.aiConnect && (
                  <DropdownMenuItem asChild>
                    <Link href="/ai-connect">
                      <Bot /> Kết nối AI
                    </Link>
                  </DropdownMenuItem>
                )}
                {user.canReset && (
                  <DropdownMenuItem onSelect={() => confirm("Xoá toàn bộ dữ liệu và nạp lại dữ liệu mẫu?") && resetDemoData()}>
                    <RotateCcw /> Reset dữ liệu mẫu
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => signOut()}>
                  <LogOut /> {user.impersonating ? "Thoát đăng nhập thay" : "Đăng xuất"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
