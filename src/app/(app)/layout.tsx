import type { NavGroup, NavItem } from "@/components/nav-icons";
// Module Nhân sự (độc lập)
import { canManageHR, canPayPayroll, isLeaveApprover } from "@/lib/hr/access";
import { db, type CoreDB } from "@/lib/data/repo";
import { catalogPackKey } from "@/lib/data/catalog-pack";
import { CatalogPreload } from "@/components/catalog-preload";
import { appBuild, shellCounts } from "@/lib/data/shell-counts";
import { ROLE_LABEL } from "@/lib/domain/labels";
import type { User } from "@/lib/domain/types";
import { can, canManageBusinessSettings, canManageContentBlocks, canManageTemplates, canManageTours, canUseTasks, canViewCatalog, canViewCustomers, canViewOverview, canViewRequests, canViewSuppliers, canViewTours, isAdmin } from "@/lib/rbac";
import { emailSendEnabled, mcpEnabled, quotesEnabled, releaseMenuEnabled, tasksEnabled } from "@/lib/features";
import { ShellB4, type ShellSection } from "@/components/shell-b4";
import { impersonation, requireUser } from "@/lib/session";
import { ImpersonationBanner } from "@/components/impersonation-banner";
import { EmailProvider } from "@/components/email-context";
import { LiveProvider } from "@/components/live";
import { canSendFrom, emailConfig } from "@/lib/email/config";

function navFor(user: User, d: CoreDB, badges: Record<string, number>): NavGroup[] {
  // Bán hàng & Điều hành: các trang cốt lõi
  // Dashboard (trang chủ, khối theo vai trò) — dòng đầu menu, không có tiêu đề nhóm
  const home: NavGroup = { label: "", items: [{ href: "/", label: "Dashboard", icon: "dashboard" }] };
  if (tasksEnabled(d.settings) && canUseTasks(user)) home.items.push({ href: "/tasks", label: "Công việc", icon: "tasks" });
  const sales: NavGroup = { label: "Bán hàng & Điều hành", items: [] };
  if (badges["/leads"] !== undefined) sales.items.push({ href: "/leads", label: "Pancake Leads", icon: "message" });
  if (canViewCustomers(user)) sales.items.push({ href: "/customers", label: "Khách hàng", icon: "users" });
  if (canViewRequests(user)) sales.items.push({ href: "/requests", label: "Requests", icon: "inbox" });
  if (can(user, "booking.view")) sales.items.push({ href: "/bookings", label: "Bookings", icon: "booking" });

  // Kế toán
  const acc: NavGroup = { label: "Kế toán", items: [] };
  // D26: Thu chi — tiền về chờ xác nhận / đề nghị thanh toán (Kế toán, Quản lý, Quản trị)
  if (can(user, "finance.manage")) acc.items.push({ href: "/cash", label: "Thu chi", icon: "wallet" });
  if (can(user, "ops.edit") || can(user, "finance.manage")) acc.items.push({ href: "/operations/payables", label: "Trả nhà cung cấp", icon: "receipt" });
  if (can(user, "finance.view_all")) acc.items.push({ href: "/finance", label: "Tài chính", icon: "bank" });

  // Danh mục
  const catalog: NavGroup = { label: "Danh mục", items: [] };
  if (canViewTours(user) && quotesEnabled(d.settings)) catalog.items.push({ href: "/tours", label: "Tour mẫu", icon: "map" });
  if (canViewSuppliers(user) && user.role !== "SALES" && user.role !== "SALES_MANAGER") catalog.items.push({ href: "/suppliers", label: "Nhà cung cấp", icon: "supplier" });
  if (canViewCatalog(user)) catalog.items.push({ href: "/catalog", label: "Dịch vụ & giá", icon: "package" });
  if (can(user, "ops.view") && user.role !== "SALES") catalog.items.push({ href: "/operations/resources", label: "Guide & tài xế", icon: "idcard" });

  const mgmt: NavGroup = { label: "Quản lý", items: [] };
  if (canViewOverview(user)) mgmt.items.push({ href: "/overview", label: "Tổng quan", icon: "chart" });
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
    admin.items.push({ href: "/admin/log", label: "Nhật ký", icon: "log" });
  }

  // Nhân sự (module HR độc lập)
  const hr: NavGroup = { label: "Nhân sự", items: [{ href: "/hr", label: "Của tôi", icon: "user" }] };
  if (isLeaveApprover(user)) hr.items.push({ href: "/hr/leaves", label: "Nghỉ phép & lịch làm việc", icon: "leave" });
  if (canManageHR(user)) hr.items.push({ href: "/hr/employees", label: "Nhân viên", icon: "users" });
  if (canPayPayroll(user)) hr.items.push({ href: "/hr/payroll", label: "Bảng lương", icon: "payroll" });

  // Pipeline, Phiếu điều tour (danh sách) và Lịch tour đã gộp vào view Board / Calendar của Requests, Bookings (12/2026)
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
 * Menu B4: chia lại các trang của navFor theo việc — menu dọc (Dashboard · Bán hàng · Điều hành · Kế toán · Danh mục · Báo cáo),
 * menu ⚙ (Thông số · Quản trị · Nhân sự), menu avatar (trang của riêng mình). Trang không có trong danh sách (quyền / menu gọn) tự ẩn.
 */
function shellNav(groups: NavGroup[]) {
  const all = new Map(groups.flatMap((g) => g.items).map((i) => [i.href, i]));
  const pick = (label: string, hrefs: string[], rename: Record<string, string> = {}): ShellSection => ({
    label,
    items: hrefs.map((h) => all.get(h)).filter((i): i is NavItem => !!i).map((i) => (rename[i.href] ? { ...i, label: rename[i.href] } : i)),
  });
  const sections = [
    pick("", ["/", "/tasks"]),
    pick("Bán hàng", ["/leads", "/requests", "/customers"]),
    pick("Điều hành", ["/bookings", "/operations/resources"]),
    pick("Kế toán", ["/cash", "/operations/payables", "/finance"]),
    pick("Danh mục", ["/tours", "/suppliers", "/catalog", "/templates"]),
    pick("Báo cáo", ["/overview", "/reports/commission"]),
  ].filter((s) => s.items.length > 0);
  const gear = [
    pick("Thông số", ["/settings"]),
    pick("Quản trị", ["/admin/users", "/admin/features", "/admin/integrations", "/admin/import", "/admin/log"]),
    pick("Nhân sự", ["/hr/leaves", "/hr/employees", "/hr/payroll"]),
  ].filter((s) => s.items.length > 0);
  const personal = pick("", ["/hr"], { "/hr": "Hồ sơ & ngày phép của tôi" }).items;
  return { sections, gear, personal };
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [imp, d, counts] = await Promise.all([impersonation(), db(), shellCounts(user)]);
  const emailCfg = emailConfig();
  const emailCaps = { on: emailSendEnabled(d.settings) && !imp && canSendFrom(user.email, emailCfg), mode: emailCfg.mode, from: user.email };
  const userInfo = { name: user.name, email: user.email, roleLabel: ROLE_LABEL[user.role], impersonating: !!imp, canReset: !imp && user.role === "ADMIN" && (!process.env.DATABASE_URL || process.env.DEMO_SEED === "1"), aiConnect: mcpEnabled(d.settings) };
  const nav = shellNav(navFor(user, d, counts.badges));
  return (
    <LiveProvider initial={counts} build={appBuild()}>
      {/* Bọc cả khung: ngăn invoice nằm trong ShellB4 cũng gửi email */}
      <EmailProvider caps={emailCaps}>
        <ShellB4 sections={nav.sections} gear={nav.gear} personal={nav.personal} user={userInfo}
          quick={{ pay: can(user, "finance.manage") || can(user, "booking.edit_any") || user.role === "SALES", request: can(user, "request.create"), note: canViewRequests(user) || can(user, "booking.view") }}>
          {children}
        </ShellB4>
      </EmailProvider>
      {quotesEnabled(d.settings) && canManageTours(user) && <CatalogPreload packKey={await catalogPackKey()} />}
      {imp && <ImpersonationBanner userName={user.name} adminName={imp.admin.name} expiresAt={imp.expiresAt} />}
    </LiveProvider>
  );
}
