import { AppSidebar, type NavGroup } from "@/components/app-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { unreadCount } from "@/lib/data/notifications";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { ROLE_LABEL } from "@/lib/domain/labels";
import type { User } from "@/lib/domain/types";
import { can, canManageTemplates, canViewCatalog, canViewRequests } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

async function navFor(user: User): Promise<NavGroup[]> {
  const today = todayISO();
  const myDue = (await db()).requests.filter(
    (r) =>
      (can(user, "request.view_all") ? user.role !== "MARKETING" : r.salesId === user.id) &&
      r.nextFollowUpAt &&
      r.nextFollowUpAt <= today &&
      !["WON", "LOST"].includes(r.status),
  ).length;

  const sales: NavGroup = { label: "Bán hàng", items: [] };
  if (canViewRequests(user)) sales.items.push({ href: "/pipeline", label: "Pipeline", icon: "kanban" });
  if (canViewRequests(user)) sales.items.push({ href: "/requests", label: "Requests", icon: "inbox" });
  if (user.role !== "MARKETING" && canViewRequests(user))
    sales.items.push({ href: "/follow-ups", label: "Follow-up hôm nay", icon: "phone", badge: myDue });
  if (can(user, "booking.view")) sales.items.push({ href: "/bookings", label: "Bookings", icon: "booking" });
  if (canViewRequests(user) && user.role !== "MARKETING") sales.items.push({ href: "/customers", label: "Khách hàng", icon: "users" });

  const ops: NavGroup = { label: "Điều hành", items: [] };
  if (can(user, "ops.view") && user.role !== "SALES") {
    ops.items.push({ href: "/operations", label: "Phiếu điều tour", icon: "ops" });
  }
  if (can(user, "ops.view") && user.role !== "SALES") ops.items.unshift({ href: "/operations/board", label: "Điều hành hôm nay", icon: "today" });
  if (can(user, "ops.view")) ops.items.push({ href: "/operations/calendar", label: "Lịch tour", icon: "calendar" });
  if (can(user, "ops.view") && user.role !== "SALES") ops.items.push({ href: "/operations/resources", label: "Guide & tài xế", icon: "users" });
  if (can(user, "ops.edit")) ops.items.push({ href: "/operations/payables", label: "Trả nhà cung cấp", icon: "wallet" });

  const mgmt: NavGroup = { label: "Quản lý", items: [] };
  if (can(user, "commission.view_all") || user.role === "SALES")
    mgmt.items.push({ href: "/reports/commission", label: "Hoa hồng & KPI", icon: "percent" });
  if (canViewCatalog(user)) mgmt.items.push({ href: "/catalog", label: "Danh mục & giá", icon: "package" });
  if (can(user, "finance.view_all")) mgmt.items.push({ href: "/finance", label: "Tài chính", icon: "wallet" });
  if (canManageTemplates(user)) mgmt.items.push({ href: "/templates", label: "Mẫu tin nhắn", icon: "message" });
  if (can(user, "settings.manage")) mgmt.items.push({ href: "/settings", label: "Cài đặt", icon: "settings" });

  const home: NavGroup = {
    label: "Chung",
    items: [
      { href: "/", label: "Hôm nay", icon: "today" },
      { href: "/notifications", label: "Thông báo", icon: "bell", badge: await unreadCount(user.id) },
      { href: "/overview", label: "Tổng quan", icon: "dashboard" },
    ],
  };
  return [home, sales, ops, mgmt].filter(
    (g) => g.items.length > 0,
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <SidebarProvider>
      <AppSidebar groups={await navFor(user)} user={{ name: user.name, email: user.email, roleLabel: ROLE_LABEL[user.role], canReset: user.role === "ADMIN" && (!process.env.DATABASE_URL || process.env.DEMO_SEED === "1") }} />
      <SidebarInset>{children}</SidebarInset>
    </SidebarProvider>
  );
}
