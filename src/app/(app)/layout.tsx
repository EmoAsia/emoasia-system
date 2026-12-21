import { AppSidebar, type NavGroup } from "@/components/app-sidebar";
// Module Nhân sự (độc lập)
import { canApproveLeave, canManageHR, isLeaveApprover } from "@/lib/hr/access";
import { hrData } from "@/lib/hr/repo";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { unreadCount } from "@/lib/data/notifications";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { ROLE_LABEL } from "@/lib/domain/labels";
import type { User } from "@/lib/domain/types";
import { chatLeadScope } from "@/lib/rbac";
import { countNewChatLeads, hasChatChannels } from "@/lib/integrations/leads";
import { can, canManageBusinessSettings, canManageContentBlocks, canManageTemplates, canViewCatalog, canViewRequests, canViewSuppliers, canViewTours, isAdmin } from "@/lib/rbac";
import { emailSendEnabled, mcpEnabled, quotesEnabled, releaseMenuEnabled, uxShellEnabled } from "@/lib/features";
import { ShellB4, type ShellSection } from "@/components/shell-b4";
import { ShellProvider } from "@/components/shell-context";
import type { NavItem } from "@/components/app-sidebar";
import { impersonation, requireUser } from "@/lib/session";
import { ImpersonationBanner } from "@/components/impersonation-banner";
import { UnreadProvider } from "@/components/notification-bell";
import { EmailProvider } from "@/components/email-context";
import { canSendFrom, emailConfig } from "@/lib/email/config";

/** Số chờ xử lý ở Thu chi: tiền về chờ xác nhận + đề nghị thanh toán chờ lập lệnh / chờ chi */
async function cashBadge(): Promise<number> {
  const [r] = await (await sql()).query<{ n: number }>(
    `SELECT (SELECT count(*) FROM app.fin_txn WHERE needs_confirm AND voided_at IS NULL)
          + (SELECT count(*) FROM app.payment_request WHERE status IN ('PENDING', 'ORDERED')) AS n`,
  );
  return Number(r?.n ?? 0);
}

async function navFor(user: User): Promise<NavGroup[]> {
  const leadScope = chatLeadScope(user);
  // Chạy song song mọi truy vấn của menu (badge, cờ tính năng)
  const [d, chatBadge, cash, hr0] = await Promise.all([
    db(),
    leadScope ? hasChatChannels().then((has) => (has ? countNewChatLeads(leadScope === "MINE" ? user.id : undefined) : null)) : null,
    can(user, "finance.manage") ? cashBadge() : 0,
    isLeaveApprover(user) ? hrData() : null,
  ]);

  // Bán hàng & Điều hành: các trang cốt lõi
  // Dashboard (trang chủ, khối theo vai trò) — dòng đầu menu, không có tiêu đề nhóm
  const home: NavGroup = { label: "", items: [{ href: "/", label: "Dashboard", icon: "dashboard" }] };
  const sales: NavGroup = { label: "Bán hàng & Điều hành", items: [] };
  if (canViewRequests(user)) sales.items.push({ href: "/pipeline", label: "Pipeline", icon: "kanban" });
  if (chatBadge !== null) sales.items.push({ href: "/leads", label: "Pancake Leads", icon: "message", badge: chatBadge });
  if (canViewRequests(user) && user.role !== "MARKETING") sales.items.push({ href: "/customers", label: "Khách hàng", icon: "users" });
  if (canViewRequests(user)) sales.items.push({ href: "/requests", label: "Requests", icon: "inbox" });
  if (can(user, "booking.view")) sales.items.push({ href: "/bookings", label: "Bookings", icon: "booking" });
  if (can(user, "ops.view") && user.role !== "SALES") sales.items.push({ href: "/operations", label: "Phiếu điều tour", icon: "ops" });
  if (can(user, "ops.view")) sales.items.push({ href: "/operations/calendar", label: "Lịch tour", icon: "calendar" });

  // Kế toán
  const acc: NavGroup = { label: "Kế toán", items: [] };
  // D26: Thu chi — tiền về chờ xác nhận / đề nghị thanh toán (Kế toán, Quản lý, Quản trị)
  if (can(user, "finance.manage")) acc.items.push({ href: "/cash", label: "Thu chi", icon: "wallet", badge: cash });
  if (can(user, "ops.edit")) acc.items.push({ href: "/operations/payables", label: "Trả nhà cung cấp", icon: "receipt" });
  if (can(user, "finance.view_all")) acc.items.push({ href: "/finance", label: "Tài chính", icon: "bank" });

  // Danh mục
  const catalog: NavGroup = { label: "Danh mục", items: [] };
  if (canViewTours(user) && quotesEnabled(d.settings)) catalog.items.push({ href: "/tours", label: "Tour mẫu", icon: "map" });
  if (canViewSuppliers(user) && user.role !== "SALES" && user.role !== "SALES_MANAGER") catalog.items.push({ href: "/suppliers", label: "Nhà cung cấp", icon: "supplier" });
  if (canViewCatalog(user)) catalog.items.push({ href: "/catalog", label: "Dịch vụ & giá", icon: "package" });
  if (can(user, "ops.view") && user.role !== "SALES") catalog.items.push({ href: "/operations/resources", label: "Guide & tài xế", icon: "idcard" });

  const mgmt: NavGroup = { label: "Quản lý", items: [] };
  if (user.role !== "USER") mgmt.items.push({ href: "/overview", label: "Tổng quan", icon: "chart" });
  if (can(user, "commission.view_all") || user.role === "SALES")
    mgmt.items.push({ href: "/reports/commission", label: "Hoa hồng & KPI", icon: "percent" });
  if (canManageTemplates(user) || canManageContentBlocks(user)) mgmt.items.push({ href: "/templates", label: "Mẫu nội dung", icon: "template" });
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
  const hr: NavGroup = { label: "Nhân sự", items: [{ href: "/hr", label: "Của tôi", icon: "user" }] };
  if (hr0) {
    const { employees, leaves } = hr0;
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

  // Trang Hôm nay (/today) và Điều hành hôm nay (/operations/board) đã gỡ 12/2026. Thông báo ở chuông header
  // D26: menu gọn theo phạm vi release (cờ releaseMenu) — Quản trị luôn thấy đủ
  if (releaseMenuEnabled(d.settings) && !isAdmin(user)) {
    const keep = new Set(["/leads", "/requests", "/bookings", "/cash", "/operations/payables"]);
    const all = [sales, acc].flatMap((g) => g.items).filter((i) => keep.has(i.href));
    const work: NavGroup = { label: "Công việc", items: [...keep].map((h) => all.find((i) => i.href === h)).filter((i) => !!i) };
    return [home, work, hr].filter((g) => g.items.length > 0);
  }
  return [home, sales, acc, catalog, mgmt, hr, admin].filter(
    (g) => g.items.length > 0,
  );
}

/**
 * Menu B4 (cờ uxShell): chia lại các trang của navFor theo việc — menu dọc (Dashboard · Bán hàng · Điều hành · Kế toán · Danh mục · Báo cáo),
 * menu ⚙ (Thông số · Quản trị · Nhân sự), menu avatar (trang của riêng mình). Trang không có trong danh sách (quyền / menu gọn) tự ẩn.
 */
function shellNav(groups: NavGroup[]) {
  const all = new Map(groups.flatMap((g) => g.items).map((i) => [i.href, i]));
  const pick = (label: string, hrefs: string[], rename: Record<string, string> = {}): ShellSection => ({
    label,
    items: hrefs.map((h) => all.get(h)).filter((i): i is NavItem => !!i).map((i) => (rename[i.href] ? { ...i, label: rename[i.href] } : i)),
  });
  const sections = [
    pick("", ["/"]),
    pick("Bán hàng", ["/pipeline", "/leads", "/requests", "/customers"]),
    pick("Điều hành", ["/bookings", "/operations", "/operations/calendar", "/operations/resources"]),
    pick("Kế toán", ["/cash", "/operations/payables", "/finance"]),
    pick("Danh mục", ["/tours", "/suppliers", "/catalog", "/templates"]),
    pick("Báo cáo", ["/overview", "/reports/commission"]),
  ].filter((s) => s.items.length > 0);
  const gear = [
    pick("Thông số", ["/settings"]),
    pick("Quản trị", ["/admin/users", "/admin/features", "/admin/integrations", "/admin/import"]),
    pick("Nhân sự", ["/hr/leaves", "/hr/employees", "/hr/payroll"]),
  ].filter((s) => s.items.length > 0);
  const personal = pick("", ["/hr"], { "/hr": "Hồ sơ & ngày phép của tôi" }).items;
  return { sections, gear, personal };
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [imp, groups, d, unread] = await Promise.all([impersonation(), navFor(user), db(), unreadCount(user.id)]);
  const emailCfg = emailConfig();
  const emailCaps = { on: emailSendEnabled(d.settings) && !imp && canSendFrom(user.email, emailCfg), mode: emailCfg.mode, from: user.email };
  const userInfo = { name: user.name, email: user.email, roleLabel: ROLE_LABEL[user.role], impersonating: !!imp, canReset: !imp && user.role === "ADMIN" && (!process.env.DATABASE_URL || process.env.DEMO_SEED === "1"), aiConnect: mcpEnabled(d.settings) };
  if (uxShellEnabled(d.settings)) {
    const nav = shellNav(groups);
    return (
      <ShellProvider kind="b4">
        <SidebarProvider className="block">
          <UnreadProvider count={unread}>
            <ShellB4 sections={nav.sections} gear={nav.gear} personal={nav.personal} user={userInfo}
              quick={{ pay: can(user, "finance.manage") || can(user, "booking.edit_any") || user.role === "SALES", request: can(user, "request.create"), note: canViewRequests(user) || can(user, "booking.view") }}>
              {imp && <ImpersonationBanner userName={user.name} adminName={imp.admin.name} expiresAt={imp.expiresAt} />}
              <EmailProvider caps={emailCaps}>{children}</EmailProvider>
            </ShellB4>
          </UnreadProvider>
        </SidebarProvider>
      </ShellProvider>
    );
  }
  return (
    <SidebarProvider>
      <AppSidebar
        groups={groups}
        user={{ name: user.name, email: user.email, roleLabel: ROLE_LABEL[user.role], impersonating: !!imp, canReset: !imp && user.role === "ADMIN" && (!process.env.DATABASE_URL || process.env.DEMO_SEED === "1"), aiConnect: mcpEnabled(d.settings) }}
      />
      <SidebarInset className="min-w-0">
        {imp && <ImpersonationBanner userName={user.name} adminName={imp.admin.name} expiresAt={imp.expiresAt} />}
        <UnreadProvider count={unread}><EmailProvider caps={emailCaps}>{children}</EmailProvider></UnreadProvider>
      </SidebarInset>
    </SidebarProvider>
  );
}
