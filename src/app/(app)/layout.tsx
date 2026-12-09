import { AppSidebar, type NavGroup } from "@/components/app-sidebar";
// Module Nhân sự (độc lập)
import { canApproveLeave, canManageHR, isLeaveApprover } from "@/lib/hr/access";
import { hrData } from "@/lib/hr/repo";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { unreadCount } from "@/lib/data/notifications";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { ROLE_LABEL } from "@/lib/domain/labels";
import type { User } from "@/lib/domain/types";
import { canManageChatLeads, managesSales } from "@/lib/rbac";
import { countNewChatLeads, hasChatChannels } from "@/lib/integrations/leads";
import { can, canManageBusinessSettings, canManageContentBlocks, canManageFinance, canManageTemplates, canViewCatalog, canViewRequests, canViewSuppliers, canViewTours, isAdmin } from "@/lib/rbac";
import { mcpEnabled, quotesEnabled, settlementEnabled } from "@/lib/features";
import { impersonation, requireUser } from "@/lib/session";
import { ImpersonationBanner } from "@/components/impersonation-banner";

async function navFor(user: User): Promise<NavGroup[]> {
  const today = todayISO();
  const myDue = (await db()).requests.filter(
    (r) =>
      (managesSales(user) || r.salesId === user.id) &&
      r.nextFollowUpAt &&
      r.nextFollowUpAt <= today &&
      !["WON", "LOST"].includes(r.status),
  ).length;

  const sales: NavGroup = { label: "Bán hàng", items: [] };
  if (canViewRequests(user)) sales.items.push({ href: "/pipeline", label: "Pipeline", icon: "kanban" });
  if (canViewRequests(user)) sales.items.push({ href: "/requests", label: "Requests", icon: "inbox" });
  if (canManageChatLeads(user) && (await hasChatChannels()))
    sales.items.push({ href: "/leads", label: "Lead từ Pancake", icon: "message", badge: await countNewChatLeads() });
  if (managesSales(user) || user.role === "SALES")
    sales.items.push({ href: "/follow-ups", label: "Follow-up hôm nay", icon: "phone", badge: myDue });
  // Người không làm bán hàng (điều hành, kế toán…): Bookings nằm trong nhóm Điều hành
  const bookingsInOps = !canViewRequests(user) && can(user, "ops.view");
  if (can(user, "booking.view") && !bookingsInOps) sales.items.push({ href: "/bookings", label: "Bookings", icon: "booking" });
  if (canViewRequests(user) && user.role !== "MARKETING") sales.items.push({ href: "/customers", label: "Khách hàng", icon: "users" });
  if (canViewTours(user) && quotesEnabled((await db()).settings)) sales.items.push({ href: "/tours", label: "Tour mẫu", icon: "map" });

  const ops: NavGroup = { label: "Điều hành", items: [] };
  if (can(user, "ops.view") && user.role !== "SALES") {
    ops.items.push({ href: "/operations", label: "Phiếu điều tour", icon: "ops" });
  }
  if (can(user, "ops.view") && user.role !== "SALES") ops.items.unshift({ href: "/operations/board", label: "Điều hành hôm nay", icon: "today" });
  if (can(user, "booking.view") && bookingsInOps) ops.items.push({ href: "/bookings", label: "Bookings", icon: "booking" });
  if (can(user, "ops.view")) ops.items.push({ href: "/operations/calendar", label: "Lịch tour", icon: "calendar" });
  if (can(user, "ops.view") && user.role !== "SALES") ops.items.push({ href: "/operations/resources", label: "Guide & tài xế", icon: "users" });
  if (canViewSuppliers(user) && user.role !== "SALES" && user.role !== "SALES_MANAGER") ops.items.push({ href: "/suppliers", label: "Nhà cung cấp", icon: "supplier" });
  if (can(user, "ops.edit")) ops.items.push({ href: "/operations/payables", label: "Trả nhà cung cấp", icon: "wallet" });

  const mgmt: NavGroup = { label: "Quản lý", items: [] };
  // Báo cáo trước, cấu hình sau
  if (can(user, "finance.view_all")) mgmt.items.push({ href: "/finance", label: "Tài chính", icon: "wallet" });
  if (can(user, "commission.view_all") || user.role === "SALES")
    mgmt.items.push({ href: "/reports/commission", label: "Hoa hồng & KPI", icon: "percent" });
  if (canViewCatalog(user)) mgmt.items.push({ href: "/catalog", label: "Danh mục & giá", icon: "package" });
  if (canManageTemplates(user) || canManageContentBlocks(user)) mgmt.items.push({ href: "/templates", label: "Mẫu nội dung", icon: "message" });
  if (canManageBusinessSettings(user)) mgmt.items.push({ href: "/settings", label: "Thông số kinh doanh", icon: "sliders" });

  // Quản trị hệ thống (chỉ Quản trị)
  const admin: NavGroup = { label: "Quản trị", items: [] };
  if (isAdmin(user)) {
    admin.items.push({ href: "/admin/users", label: "Người dùng & phân quyền", icon: "shield" });
    admin.items.push({ href: "/admin/features", label: "Tính năng", icon: "toggle" });
    admin.items.push({ href: "/admin/integrations", label: "Tích hợp", icon: "plug" });
    admin.items.push({ href: "/admin/import", label: "Import dữ liệu", icon: "upload" });
  }

  // Kế toán (F1–F3, bật bằng features.settlement)
  const acc: NavGroup = { label: "Kế toán", items: [] };
  const d0 = await db();
  if (settlementEnabled(d0.settings) && can(user, "finance.view_all")) {
    const waiting = d0.bookings.filter((b) => b.settlementStatus === "SUBMITTED").length;
    acc.items.push({ href: "/finance/settlements", label: "Quyết toán tour", icon: "receipt", badge: canManageFinance(user) ? waiting : 0 });
    acc.items.push({ href: "/finance/report", label: "Báo cáo tháng & khoá sổ", icon: "report" });
    if (canManageFinance(user)) acc.items.push({ href: "/finance/pnl", label: "Kết quả kinh doanh", icon: "chart" });
    acc.items.push({ href: "/finance/cashbook", label: "Sổ quỹ", icon: "cashbook" });
    acc.items.push({ href: "/finance/suppliers", label: "Công nợ NCC", icon: "scale" });
    acc.items.push({ href: "/finance/invoices", label: "Hoá đơn & MISA", icon: "invoice" });
    if (canManageFinance(user)) acc.items.push({ href: "/finance/accounts", label: "Quỹ & danh mục thu chi", icon: "bank" });
  }

  // Nhân sự (module HR độc lập)
  const hr: NavGroup = { label: "Nhân sự", items: [{ href: "/hr", label: "Của tôi", icon: "idcard" }] };
  if (isLeaveApprover(user)) {
    const { employees, leaves } = await hrData();
    const waiting = leaves.filter((l) => {
      const e = l.status === "PENDING" && employees.find((x) => x.id === l.employeeId);
      return e && canApproveLeave(user, e);
    }).length;
    hr.items.push({ href: "/hr/leaves", label: "Nghỉ phép", icon: "leave", badge: waiting });
  }
  if (canManageHR(user)) {
    hr.items.push({ href: "/hr/employees", label: "Nhân viên", icon: "users" });
    hr.items.push({ href: "/hr/payroll", label: "Bảng lương", icon: "payroll" });
  }

  const home: NavGroup = {
    label: "Chung",
    items: [
      { href: "/", label: "Hôm nay", icon: "today" },
      { href: "/notifications", label: "Thông báo", icon: "bell", badge: await unreadCount(user.id) },
      ...(user.role === "USER" ? [] : [{ href: "/overview", label: "Tổng quan", icon: "dashboard" as const }]),
    ],
  };
  return [home, sales, ops, mgmt, acc, hr, admin].filter(
    (g) => g.items.length > 0,
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const imp = await impersonation();
  return (
    <SidebarProvider>
      <AppSidebar
        groups={await navFor(user)}
        user={{ name: user.name, email: user.email, roleLabel: ROLE_LABEL[user.role], impersonating: !!imp, canReset: !imp && user.role === "ADMIN" && (!process.env.DATABASE_URL || process.env.DEMO_SEED === "1"), aiConnect: mcpEnabled((await db()).settings) }}
      />
      <SidebarInset className="min-w-0">
        {imp && <ImpersonationBanner userName={user.name} adminName={imp.admin.name} expiresAt={imp.expiresAt} />}
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}
