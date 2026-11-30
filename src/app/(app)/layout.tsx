import { AppSidebar, type NavGroup } from "@/components/app-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { ROLE_LABEL } from "@/lib/domain/labels";
import type { User } from "@/lib/domain/types";
import { can, canViewRequests } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

function navFor(user: User): NavGroup[] {
  const today = todayISO();
  const myDue = db().requests.filter(
    (r) =>
      (can(user, "request.view_all") ? user.role !== "MARKETING" : r.salesId === user.id) &&
      r.nextFollowUpAt &&
      r.nextFollowUpAt <= today &&
      !["WON", "LOST"].includes(r.status),
  ).length;

  const sales: NavGroup = { label: "Bán hàng", items: [] };
  if (canViewRequests(user)) sales.items.push({ href: "/requests", label: "Requests", icon: "inbox" });
  if (user.role !== "MARKETING" && canViewRequests(user))
    sales.items.push({ href: "/follow-ups", label: "Follow-up hôm nay", icon: "phone", badge: myDue });
  if (can(user, "booking.view")) sales.items.push({ href: "/bookings", label: "Bookings", icon: "booking" });

  const ops: NavGroup = { label: "Điều hành", items: [] };
  if (can(user, "ops.view") && user.role !== "SALES") {
    ops.items.push({ href: "/operations", label: "Phiếu điều tour", icon: "ops" });
  }
  if (can(user, "ops.view")) ops.items.push({ href: "/operations/calendar", label: "Lịch tour", icon: "calendar" });

  const mgmt: NavGroup = { label: "Quản lý", items: [] };
  if (can(user, "commission.view_all") || user.role === "SALES")
    mgmt.items.push({ href: "/reports/commission", label: "Hoa hồng & KPI", icon: "percent" });
  if (can(user, "catalog.manage")) mgmt.items.push({ href: "/catalog", label: "Danh mục & giá", icon: "package", soon: true });
  if (can(user, "settings.manage")) mgmt.items.push({ href: "/settings", label: "Cài đặt", icon: "settings" });

  const home: NavGroup = { label: "Chung", items: [{ href: "/", label: "Tổng quan", icon: "dashboard" }] };
  return [home, sales, ops, mgmt].filter(
    (g) => g.items.length > 0,
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <SidebarProvider>
      <AppSidebar groups={navFor(user)} user={{ name: user.name, email: user.email, roleLabel: ROLE_LABEL[user.role] }} />
      <SidebarInset>{children}</SidebarInset>
    </SidebarProvider>
  );
}
