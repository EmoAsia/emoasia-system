import { payRequestsData } from "@/lib/data/payment-requests";
import { AppSidebar, type NavGroup } from "@/components/app-sidebar";
// Module Nhân sự (độc lập)
import { canApproveLeave, canManageHR, isLeaveApprover } from "@/lib/hr/access";
import { hrData } from "@/lib/hr/repo";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { unreadCount } from "@/lib/data/notifications";
import { db } from "@/lib/data/repo";
import { ROLE_LABEL } from "@/lib/domain/labels";
import type { User } from "@/lib/domain/types";
import { chatLeadScope } from "@/lib/rbac";
import { countNewChatLeads, hasChatChannels } from "@/lib/integrations/leads";
import { can, canManageBusinessSettings, canManageContentBlocks, canManageTemplates, canViewCatalog, canViewRequests, canViewSuppliers, canViewTours, canViewTransport, isAdmin } from "@/lib/rbac";
import { mcpEnabled, quotesEnabled, releaseMenuEnabled } from "@/lib/features";
import { impersonation, requireUser } from "@/lib/session";
import { ImpersonationBanner } from "@/components/impersonation-banner";
import { UnreadProvider } from "@/components/notification-bell";

async function navFor(user: User): Promise<NavGroup[]> {

  // Bán hàng & Điều hành: các trang cốt lõi
  // Dashboard (trang chủ, khối theo vai trò) — dòng đầu menu, không có tiêu đề nhóm
  const home: NavGroup = { label: "", items: [{ href: "/", label: "Dashboard", icon: "dashboard" }] };
  const sales: NavGroup = { label: "Bán hàng & Điều hành", items: [] };
  if (canViewRequests(user)) sales.items.push({ href: "/pipeline", label: "Pipeline", icon: "kanban" });
  const leadScope = chatLeadScope(user);
  if (leadScope && (await hasChatChannels()))
    sales.items.push({ href: "/leads", label: "Pancake Leads", icon: "message", badge: await countNewChatLeads(leadScope === "MINE" ? user.id : undefined) });
  if (canViewRequests(user) && user.role !== "MARKETING") sales.items.push({ href: "/customers", label: "Khách hàng", icon: "users" });
  if (canViewRequests(user)) sales.items.push({ href: "/requests", label: "Requests", icon: "inbox" });
  if (can(user, "booking.view")) sales.items.push({ href: "/bookings", label: "Bookings", icon: "booking" });
  if (can(user, "ops.view") && user.role !== "SALES") sales.items.push({ href: "/operations", label: "Phiếu điều tour", icon: "ops" });
  if (can(user, "ops.view")) sales.items.push({ href: "/operations/calendar", label: "Lịch tour", icon: "calendar" });

  // Kế toán
  const acc: NavGroup = { label: "Kế toán", items: [] };
  // D26: Thu chi — tiền về chờ xác nhận / đề nghị thanh toán (Kế toán, Quản lý, Quản trị)
  if (can(user, "finance.manage")) acc.items.push({ href: "/cash", label: "Thu chi", icon: "wallet", badge: (await db()).finTxns.filter((t) => t.needsConfirm && !t.voidedAt).length + (await payRequestsData()).requests.filter((r) => r.status === "PENDING" || r.status === "ORDERED").length });
  if (can(user, "ops.edit")) acc.items.push({ href: "/operations/payables", label: "Trả nhà cung cấp", icon: "receipt" });
  if (can(user, "finance.view_all")) acc.items.push({ href: "/finance", label: "Tài chính", icon: "chart" });

  // Danh mục
  const catalog: NavGroup = { label: "Danh mục", items: [] };
  if (canViewTours(user) && quotesEnabled((await db()).settings)) catalog.items.push({ href: "/tours", label: "Tour mẫu", icon: "map" });
  if (canViewSuppliers(user) && user.role !== "SALES" && user.role !== "SALES_MANAGER") catalog.items.push({ href: "/suppliers", label: "Nhà cung cấp", icon: "supplier" });
  if (canViewCatalog(user)) catalog.items.push({ href: "/catalog", label: "Dịch vụ & giá", icon: "package" });
  if (canViewTransport(user)) catalog.items.push({ href: "/transport", label: "Xe & tuyến", icon: "bus" });
  if (can(user, "ops.view") && user.role !== "SALES") catalog.items.push({ href: "/operations/resources", label: "Guide & tài xế", icon: "idcard" });

  const mgmt: NavGroup = { label: "Quản lý", items: [] };
  if (user.role !== "USER") mgmt.items.push({ href: "/overview", label: "Tổng quan", icon: "dashboard" });
  if (can(user, "commission.view_all") || user.role === "SALES")
    mgmt.items.push({ href: "/reports/commission", label: "Hoa hồng & KPI", icon: "percent" });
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

  // Điều hành hôm nay (/operations/board) vẫn còn (mở bằng địa chỉ), không có trong menu; trang Hôm nay (/today) đã gỡ 12/2026. Thông báo ở chuông header
  // D26: menu gọn theo phạm vi release (cờ releaseMenu) — Quản trị luôn thấy đủ
  if (releaseMenuEnabled((await db()).settings) && !isAdmin(user)) {
    const keep = new Set(["/leads", "/requests", "/bookings", "/cash", "/operations/payables"]);
    const all = [sales, acc].flatMap((g) => g.items).filter((i) => keep.has(i.href));
    const work: NavGroup = { label: "Công việc", items: [...keep].map((h) => all.find((i) => i.href === h)).filter((i) => !!i) };
    return [home, work, hr].filter((g) => g.items.length > 0);
  }
  return [home, sales, acc, catalog, mgmt, hr, admin].filter(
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
        <UnreadProvider count={await unreadCount(user.id)}>{children}</UnreadProvider>
      </SidebarInset>
    </SidebarProvider>
  );
}
