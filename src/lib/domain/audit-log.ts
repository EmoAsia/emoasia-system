import { ROLE_LABEL, TEAM_LABEL } from "./labels";
import type { Role, Team } from "./types";

/**
 * Quản trị › Nhật ký: việc nhạy cảm của cả hệ thống. Thay đổi trong từng request / booking / NCC đã có Activity log tại chỗ,
 * lương không đưa vào đây.
 */
export const LOG_TYPES = [
  { id: "auth", label: "Đăng nhập", where: "a.entity = 'auth'" },
  { id: "users", label: "Tài khoản & quyền", where: "a.entity = 'app_user'" },
  { id: "as", label: "Đăng nhập thay", where: "a.entity = 'impersonation' AND a.action = 'start'" },
  { id: "settings", label: "Cài đặt", where: "a.entity IN ('setting', 'integration', 'pancake_staff', 'kpi_tier', 'fin_account', 'holiday', 'hr_contract_template')" },
  { id: "data", label: "Xuất / nhập dữ liệu", where: "(a.entity IN ('import', 'export') OR (a.entity = 'catalog' AND a.action LIKE 'import%'))" },
  { id: "contracts", label: "Hợp đồng nhân viên", where: "a.entity = 'hr_contract'" },
  { id: "bank", label: "Ngân hàng NCC", where: "a.entity = 'supplier' AND a.action LIKE 'bank%'" },
  { id: "links", label: "Link công khai", where: "a.entity = 'booking' AND a.action LIKE '%link%'" },
  { id: "ai", label: "AI", where: "a.entity IN ('mcp', 'api_token')" },
] as const;
export type LogType = (typeof LOG_TYPES)[number]["id"];

/** Điều kiện SQL của loại; không chọn loại = mọi việc nhạy cảm, trừ từng lần AI gọi (hàng trăm dòng mỗi ngày) */
export const logWhere = (type?: LogType) =>
  LOG_TYPES.find((t) => t.id === type)?.where ?? `(${LOG_TYPES.map((t) => (t.id === "ai" ? "(a.entity = 'api_token' OR (a.entity = 'mcp' AND a.action LIKE 'oauth%'))" : `(${t.where})`)).join(" OR ")})`;

export interface LogRow {
  id: string;
  at: string;
  userId?: string;
  entity: string;
  entityId?: string;
  action: string;
  detail?: Record<string, unknown>;
}

const TEXT: Record<string, string> = {
  "auth.locked": "Tạm khoá đăng nhập do sai mật khẩu nhiều lần",
  "auth.ip_blocked": "Tạm chặn một địa chỉ thử nhiều email",
  "auth.password_changed": "Đổi mật khẩu",
  "auth.device_signed_out": "Đăng xuất một thiết bị khác",
  "auth.other_devices_signed_out": "Đăng xuất mọi thiết bị khác",
  "app_user.create": "Tạo tài khoản",
  "app_user.temp_password_set": "Đặt mật khẩu tạm",
  "app_user.signed_out_everywhere": "Đăng xuất khỏi mọi thiết bị",
  "app_user.commission_rates": "Sửa tỷ lệ hoa hồng",
  "app_user.email_handover": "Đổi người giữ email",
  "setting.features": "Bật / tắt tính năng",
  "setting.ai_access": "Đổi quyền AI theo vai trò",
  "setting.vehicle_rules": "Đổi quy tắc chọn xe",
  "setting.hr": "Đổi quy định làm việc, phép năm, trả lương",
  "setting.contract": "Đổi thông số hợp đồng lao động",
  "hr_contract_template.create": "Thêm mẫu hợp đồng",
  "hr_contract_template.update": "Sửa thông tin mẫu hợp đồng",
  "hr_contract_template.edit": "Sửa lời văn mẫu hợp đồng",
  "hr_contract.create": "Lập hợp đồng",
  "hr_contract.info": "Sửa số, ngày, thời hạn hợp đồng",
  "hr_contract.override": "Sửa riêng một mục của hợp đồng",
  "hr_contract.override_off": "Bỏ sửa riêng một mục của hợp đồng",
  "hr_contract.edit": "Sửa riêng lời văn hợp đồng",
  "hr_contract.edit_off": "Bỏ sửa riêng lời văn hợp đồng",
  "hr_contract.sign": "Đánh dấu hợp đồng đã ký",
  "hr_contract.scan": "Gắn bản scan hợp đồng",
  "hr_contract.export": "Tải hợp đồng dạng Word",
  "hr_contract.cancel": "Huỷ hợp đồng đã ký",
  "hr_contract.delete": "Xoá hợp đồng nháp",
  "holiday.create": "Thêm ngày lễ",
  "holiday.update": "Sửa ngày lễ",
  "holiday.delete": "Xoá ngày lễ",
  "holiday.state": "Thêm lịch lễ nhà nước",
  "kpi_tier.replace": "Đổi bậc thưởng KPI",
  "integration.delete": "Xoá kênh Pancake",
  "integration.webhook_rotated": "Đổi địa chỉ webhook",
  "integration.check": "Kiểm tra kết nối kênh",
  "integration.save": "Sửa kênh Pancake",
  "integration.save_with_token": "Lưu token kênh Pancake",
  "pancake_staff.map_staff": "Ghép nhân viên Pancake",
  "pancake_staff.sync_staff": "Tải danh sách nhân viên Pancake",
  "fin_account.create": "Tạo quỹ",
  "fin_account.update": "Sửa quỹ",
  "import.import_trips": "Import dữ liệu theo mẫu",
  "import.export_trips": "Xuất request, booking, tiền khách",
  "export.txns": "Xuất sổ thu chi",
  "export.catalog": "Xuất danh mục & giá",
  "export.debts": "Xuất công nợ",
  "export.travellers": "Xuất danh sách đoàn",
  "export.tour_profit": "Xuất lãi tour",
  "export.commission": "Xuất hoa hồng & KPI",
  "catalog.import_sheet": "Import bảng giá",
  "catalog.import_template": "Import danh mục",
  "supplier.bank_create": "Thêm tài khoản ngân hàng",
  "supplier.bank_update": "Sửa tài khoản ngân hàng",
  "supplier.bank_verify": "Xác minh tài khoản ngân hàng",
  "supplier.bank_delete": "Xoá tài khoản ngân hàng",
  "booking.voucher_link": "Tạo link voucher",
  "booking.guide_link": "Tạo link phiếu guide",
  "booking.voucher_link_off": "Tắt link voucher",
  "booking.guide_link_off": "Tắt link phiếu guide",
  "booking.invoice_link": "Tạo link invoice",
  "mcp.oauth_allow": "Cho phép kết nối AI",
  "mcp.oauth_connect": "Kết nối AI bắt đầu dùng",
  "mcp.oauth_deny": "Từ chối kết nối AI",
  "api_token.issue": "Cấp token AI",
  "api_token.claim": "Nhận token AI",
  "api_token.revoke": "Thu hồi kết nối AI",
};
const METHOD: Record<string, string> = { password: "mật khẩu", google: "Google", demo: "chọn nhanh" };

/** Nội dung 1 dòng nhật ký; `target` = tên người / NCC / booking bị tác động */
export function logText(r: LogRow, target?: string): string {
  const dt = r.detail ?? {}, s = (k: string) => (dt[k] == null || dt[k] === "" ? undefined : String(dt[k]));
  const key = `${r.entity}.${r.action}`;
  const parts: (string | undefined)[] = [];
  if (key === "auth.login") return `Đăng nhập bằng ${METHOD[s("method") ?? ""] ?? s("method") ?? "?"}`;
  if (key === "auth.login_failed") return `Sai mật khẩu${s("failed") ? ` lần ${s("failed")}` : ""}`;
  if (key === "auth.google_denied") return `Google từ chối: ${s("email") ?? "email"} không có trong danh sách`;
  if (r.entity === "impersonation") return [`Đăng nhập thay ${target ?? s("name") ?? "?"}`, s("actions") && `${s("actions")} thao tác`, s("stoppedAt") ? undefined : "tự hết hạn / chưa thoát"].filter(Boolean).join(" · ");
  if (key === "app_user.update") {
    parts.push("Sửa tài khoản", target, s("role") && ROLE_LABEL[s("role") as Role], Array.isArray(dt.teams) && dt.teams.length ? `team ${(dt.teams as Team[]).map((t) => TEAM_LABEL[t] ?? t).join(", ")}` : undefined, dt.active === false ? "đã khoá" : undefined);
    return parts.filter(Boolean).join(" · ");
  }
  if (key === "setting.update") return `Đổi thông số: ${Object.keys((dt.to ?? {}) as object).join(", ")}`;
  if (r.entity === "mcp" && !r.action.startsWith("oauth")) return `AI gọi ${s("action") ?? r.action}${dt.ok === false ? " · lỗi" : ""}`;
  return [TEXT[key] ?? `${r.entity} · ${r.action}`, target, s("client") ?? (r.entity === "api_token" || r.entity === "integration" || r.entity === "hr_contract_template" ? s("name") : undefined), r.entity === "hr_contract" ? s("number") : undefined, r.entity === "supplier" ? s("account") : undefined, r.entity === "holiday" ? ((dt.to as { name?: string } | undefined)?.name ?? s("name") ?? s("year")) : undefined].filter(Boolean).join(" · ");
}
