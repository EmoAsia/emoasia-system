import type { LucideIcon } from "lucide-react";
import {
  BadgePercent, Banknote, Bell, BookOpenCheck, BookText, CalendarOff, ChartColumnBig, FileText, Handshake, IdCard, Inbox,
  Landmark, LayoutDashboard, LayoutTemplate, LineChart, Map as MapIcon, MessageSquareText, Package, PhoneCall, Plug, Receipt, Scale, ScrollText, Settings,
  ShieldCheck, SlidersHorizontal, Sun, ToggleRight, Upload, UserRound, Users, Wallet,
} from "lucide-react";

/** Mục menu (menu dọc + menu điện thoại của khung `shell-b4.tsx`); nhóm do `navFor` ở `(app)/layout.tsx` dựng */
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
  percent: BadgePercent,
  users: Users,
  settings: Settings,
  package: Package,
  map: MapIcon,
  today: Sun,
  bell: Bell,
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
  log: ScrollText,
  sliders: SlidersHorizontal,
  supplier: Handshake,
  template: LayoutTemplate,
  user: UserRound,
} satisfies Record<string, LucideIcon>;
