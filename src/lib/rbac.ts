import type { TxnKind } from "./domain/finance/types";
import type { Booking, Lead, Role, User } from "./domain/types";
import type { WorkTask, WorkTeam } from "./domain/work-task";

/**
 * Phân quyền theo docs/DESIGN.md mục 3. Mọi kiểm tra quyền chạy ở server.
 */
export type Permission =
  | "request.view_all"
  | "request.create"
  | "request.assign"
  | "booking.view_all"
  | "booking.edit_any"
  | "booking.view"
  | "finance.view_all"
  | "ops.view"
  | "ops.edit"
  /** Điều hành mọi booking (không cần là điều hành phụ trách) + phân công booking chưa ai phụ trách */
  | "ops.edit_all"
  | "commission.view_all"
  | "dashboard.company"
  | "dashboard.sales_team"
  | "catalog.manage"
  | "settings.manage"
  /** Ghi thu chi, mọi quỹ, chốt / mở lại tour (module Tài chính) */
  | "finance.manage";

const MATRIX: Record<Role, Permission[]> = {
  ADMIN: [
    "request.view_all", "request.create", "request.assign", "booking.view_all", "booking.edit_any", "booking.view",
    "finance.view_all", "ops.view", "ops.edit", "ops.edit_all", "commission.view_all", "dashboard.company", "dashboard.sales_team",
    "settings.manage", "catalog.manage", "finance.manage",
  ],
  MANAGER: [
    "request.view_all", "request.create", "request.assign", "booking.view_all", "booking.edit_any", "booking.view",
    "finance.view_all", "ops.view", "ops.edit", "ops.edit_all", "commission.view_all", "dashboard.company", "dashboard.sales_team",
    "settings.manage", "finance.manage", "catalog.manage",
  ],
  /**
   * Ops Manager: ngang cấp Sales Manager, nhánh điều hành, quản lý role Ops (12/2026).
   * Xem + điều hành mọi booking, phân công điều hành phụ trách; xem mọi request (không sửa); xem lợi nhuận / tài chính booking.
   */
  OPS_MANAGER: ["request.view_all", "booking.view_all", "booking.view", "finance.view_all", "ops.view", "ops.edit", "ops.edit_all"],
  SALES_MANAGER: [
    "request.view_all", "request.create", "request.assign", "booking.view_all", "booking.edit_any", "booking.view",
    "finance.view_all", "ops.view", "commission.view_all", "dashboard.sales_team",
  ],
  SALES: ["request.create", "booking.view", "ops.view"],
  /** Ops: xem mọi booking, chỉ điều hành (sửa) booking mình phụ trách (booking.opsOwnerId); không xem request */
  OPERATOR: ["booking.view_all", "booking.view", "ops.view", "ops.edit"],
  MARKETING: ["request.view_all", "request.create", "request.assign"],
  /** Kế toán: xem toàn bộ booking & tài chính, ghi thu chi, chốt / mở lại tour; không sửa phần bán / điều hành */
  ACCOUNTANT: ["booking.view_all", "booking.view", "finance.view_all", "ops.view", "commission.view_all", "dashboard.company", "finance.manage"],
  /** User: role mặc định khi tạo người dùng — chỉ Hôm nay, thông báo, nhân sự của mình; không xem request / booking / tài chính / danh mục */
  USER: [],
};

/** Quản lý (cấp trên Sales Manager / Ops Manager) */
export const isManagerRole = (role: Role) => role === "MANAGER";

/** Quản lý bán hàng: chia request cho sales, theo dõi follow-up / thu tiền toàn đội (Sales Manager, Quản lý, Quản trị) */
export const managesSales = (user: User) => can(user, "request.assign") && user.role !== "MARKETING";

/** Quyền chỉ theo Vai trò (role). Team (`user.teams`) chỉ để phân nhóm (danh sách chọn người, người nhận tin), không cấp quyền. */
export function can(user: User | null | undefined, p: Permission): boolean {
  if (!user || !user.active) return false;
  return MATRIX[user.role].includes(p);
}

/** Các vai trò có quyền p (dùng cho truy vấn SQL lọc người nhận) */
export const rolesWith = (p: Permission): Role[] => (Object.keys(MATRIX) as Role[]).filter((r) => MATRIX[r].includes(p));

/** Vai trò làm được việc của sales (phụ trách request / booking) */
export const canWorkAsSales = (user: User) => user.active && (user.role === "SALES" || user.role === "SALES_MANAGER" || user.role === "MANAGER" || user.role === "ADMIN");

/**
 * Người có trong danh sách chọn sales (sales phụ trách, sales hỗ trợ, lọc theo sales): thuộc team Sales (phân nhóm)
 * VÀ vai trò làm được việc sales. Team không cấp quyền.
 */
export const isSalesTeam = (user: User) => (user.teams ?? []).includes("SALES") && canWorkAsSales(user);

/**
 * Người được gán làm điều hành phụ trách: thuộc team Ops (phân nhóm) VÀ vai trò có quyền điều hành (`ops.edit`).
 * Team không cấp quyền: người team Ops mà vai trò không điều hành được thì không có trong danh sách.
 */
export const isOpsTeam = (user: User) => user.active && (user.teams ?? []).includes("OPS") && can(user, "ops.edit");

export function canViewRequests(user: User): boolean {
  return can(user, "request.view_all") || user.role === "SALES";
}

/** Hồ sơ khách hàng (SĐT, email, doanh thu các chuyến): ai xem được request, trừ Marketing (không xem tiền — DESIGN.md mục 3) */
export function canViewCustomers(user: User): boolean {
  return canViewRequests(user) && user.role !== "MARKETING";
}

/** Sửa hồ sơ khách: sales (khách của mình — kiểm thêm canSeeCustomer), người quản lý bán hàng */
export const canEditCustomer = (user: User): boolean => user.active && (user.role === "SALES" || managesSales(user));
/** Gộp / xoá hồ sơ khách, thấy cả hồ sơ chưa có chuyến: người chia sales (Sales Manager, Quản lý, Quản trị) */
export const canMergeCustomers = (user: User): boolean => managesSales(user);

/** Vai trò Sales: request của mình. Người đã đổi sang vai trò khác không còn quyền trên request cũ dù tên vẫn ở ô sales */
export function canSeeRequest(user: User, r: Lead): boolean {
  return can(user, "request.view_all") || (user.active && user.role === "SALES" && r.salesId === user.id);
}

export function canEditRequest(user: User, r: Lead): boolean {
  if (!user.active) return false;
  if (user.role === "ADMIN" || isManagerRole(user.role) || user.role === "SALES_MANAGER") return true;
  if (user.role === "MARKETING") return r.status === "NEW";
  return user.role === "SALES" && r.salesId === user.id;
}

/** Booking "của mình": sales chính / hỗ trợ hoặc điều hành phụ trách */
export function canSeeBooking(user: User, b: Booking): boolean {
  if (can(user, "booking.view_all")) return true;
  return can(user, "booking.view") && (b.salesId === user.id || b.supportSalesId === user.id || b.opsOwnerId === user.id);
}

/** Điều hành (sửa) 1 booking cụ thể: Ops chỉ booking mình phụ trách; Ops Manager / Quản lý / Quản trị mọi booking */
export function canOperateBooking(user: User, b: Booking): boolean {
  return canEditOps(user) && canSeeBooking(user, b) && (can(user, "ops.edit_all") || b.opsOwnerId === user.id);
}

/**
 * Sửa thông tin booking (khách, ngày, số khách, liên hệ, ghi chú). Sales: booking của mình, kể cả sau khi gửi điều hành
 * (điều hành phụ trách được báo phần thay đổi), gồm cả giá bán. Tour đã hoàn tất / booking huỷ thì khoá — `saleLock`.
 * Sau khi gửi chỉ còn ngày chốt (`canEditClosedAt`) và code (`canChangeCode`) khoá với sales.
 */
export function canEditBookingSales(user: User, b: Booking): boolean {
  if (can(user, "booking.edit_any")) return true;
  return user.role === "SALES" && b.salesId === user.id;
}

/** Sửa ngày chốt (tháng tính KPI): sales chỉ trước khi gửi điều hành; quản lý luôn được */
export function canEditClosedAt(user: User, b: Booking): boolean {
  return can(user, "booking.edit_any") || (canEditBookingSales(user, b) && b.opsStatus === "NOT_SENT");
}

/** Đổi code sau khi đã gửi điều hành: chỉ Quản lý / Điều hành (mục 5.1). */
export function canChangeCode(user: User, b: Booking): boolean {
  if (b.opsStatus === "NOT_SENT") return canEditBookingSales(user, b);
  return user.role === "ADMIN" || isManagerRole(user.role) || canOperateBooking(user, b);
}

/** Xem lợi nhuận / hoa hồng của booking */
export function canSeeProfit(user: User, b: Booking): boolean {
  if (can(user, "finance.view_all")) return true;
  return user.role === "SALES" && (b.salesId === user.id || b.supportSalesId === user.id);
}

export function canEditOps(user: User): boolean {
  return can(user, "ops.edit");
}

/** Danh sách khách, chuyến bay / visa / ăn uống: sales của booking (cả sales hỗ trợ), quản lý và điều hành */
export function canEditTravellers(user: User, b: Booking): boolean {
  return canOperateBooking(user, b) || can(user, "booking.edit_any") || (user.role === "SALES" && (b.salesId === user.id || b.supportSalesId === user.id));
}

/** Soạn + gửi Booking form: sales của booking, quản lý. Điều hành chỉ xem bản đã gửi (D24), thêm dịch vụ thì thêm ở phiếu điều tour */
export function canRequestServices(user: User, b: Booking): boolean {
  return canMarkFinalConfirmation(user, b);
}

/** Gửi xác nhận cuối cho khách là việc của sales (điều hành không liên hệ khách) — quản lý cũng đánh dấu được */
export function canMarkFinalConfirmation(user: User, b: Booking): boolean {
  return can(user, "booking.edit_any") || (user.role === "SALES" && (b.salesId === user.id || b.supportSalesId === user.id));
}

/** Ghi Nhật ký điều hành: điều hành + sales của booking (để chuyển yêu cầu của khách cho điều hành) */
export function canWriteOpsLog(user: User, b: Booking): boolean {
  return canOperateBooking(user, b) || canMarkFinalConfirmation(user, b);
}

export function canRecordPayment(user: User, b: Booking): boolean {
  return can(user, "booking.edit_any") || can(user, "finance.manage") || (user.role === "SALES" && b.salesId === user.id);
}

/** Trang Tổng quan (số tháng cả công ty / đội sales, request theo nguồn). Sales, điều hành xem số của mình ở Dashboard */
export const canViewOverview = (user: User): boolean => can(user, "dashboard.company") || can(user, "dashboard.sales_team") || (user.active && user.role === "MARKETING");

/** Quản lý tài chính (Kế toán / Quản lý / Quản trị): ghi thu chi, thấy và ghi mọi quỹ (quyết định 8.1) */
export function canManageFinance(user: User): boolean {
  return can(user, "finance.manage");
}

/** Mở trang Quyết toán guide của booking: người quyết toán được, hoặc người xem được tài chính. Nút dẫn tới trang phải hỏi cùng hàm này */
export function canOpenGuideSettle(user: User, b: Booking): boolean {
  return canSeeBooking(user, b) && (canOperateBooking(user, b) || canManageFinance(user) || can(user, "finance.view_all"));
}

/** Quỹ & danh mục thu chi, số dư đầu kỳ: Quản lý / Quản trị */
export function canManageFunds(user: User): boolean {
  return user.active && (user.role === "ADMIN" || user.role === "MANAGER");
}

/**
 * Huỷ giao dịch tiền (có nhật ký): Quản lý / Quản trị huỷ mọi khoản; Kế toán huỷ tiền khách, khoản mình ghi hoặc mình xác nhận;
 * sales / điều hành huỷ khoản mình ghi khi Kế toán chưa xác nhận; `b`: sales của booking huỷ được cả khoản chờ xác nhận người trước ghi (nhận bàn giao).
 */
export function canVoidTxn(user: User, t: { kind: TxnKind; createdById?: string; confirmedById?: string; confirmedAt?: string; needsConfirm?: boolean }, b?: Booking): boolean {
  if (canManageFunds(user)) return true;
  const customer = t.kind === "CUSTOMER_IN" || t.kind === "CUSTOMER_REFUND";
  if (canManageFinance(user)) return customer || t.createdById === user.id || t.confirmedById === user.id;
  if (t.kind === "CUSTOMER_IN" && t.needsConfirm && b && canRecordPayment(user, b)) return true;
  return user.active && !!t.createdById && t.createdById === user.id && (customer ? !!t.needsConfirm : !t.confirmedAt);
}

/** Rút đề nghị còn Chờ lập lệnh: người gửi, Kế toán, hoặc người phụ trách mọi booking trong đó (nhận bàn giao vẫn rút được) */
export function canWithdrawRequest(user: User, r: { id: string; kind: string; requestedById?: string }, lines: { requestId: string; bookingId: string }[], bookings: Booking[]): boolean {
  if (r.requestedById === user.id || canManageFinance(user)) return true;
  const ids = new Set(lines.filter((l) => l.requestId === r.id).map((l) => l.bookingId));
  const bs = bookings.filter((b) => ids.has(b.id));
  return bs.length > 0 && bs.length === ids.size && bs.every((b) => (r.kind === "REFUND" ? canRecordPayment(user, b) : canOperateBooking(user, b)));
}

/** Xem được chuyến đi (request gốc và/hoặc booking) — dùng cho trang Chuyến đi và @nhắc tên */
export function canSeeTrip(user: User, r: Lead | undefined, b: Booking | undefined): boolean {
  if (!user.active) return false;
  return (!!r && canSeeRequest(user, r)) || (!!b && canSeeBooking(user, b));
}

/** Mở được nơi đang ghi (ghi chú, tin nhắn): ghi vào booking thì theo quyền booking (Marketing không có), ghi vào request thì theo chuyến đi; `won` = booking đã chốt của request */
export const canOpenTrip = (user: User, r: Lead | undefined, b: Booking | undefined, won?: Booking): boolean => (b ? canSeeBooking(user, b) : canSeeTrip(user, r, won));

/** Nhóm Quản trị (người dùng & phân quyền, tính năng, tích hợp, import): chỉ Quản trị */
export function isAdmin(user: User): boolean {
  return user.active && user.role === "ADMIN";
}

/** Thông số kinh doanh (tỷ giá, margin, cọc, thông tin công ty / invoice, nguồn request) + sửa bậc KPI (ở Hoa hồng & KPI): Quản trị + Quản lý */
export function canManageBusinessSettings(user: User): boolean {
  return user.active && (user.role === "ADMIN" || user.role === "MANAGER");
}

/** Quản lý mẫu tin gửi khách */
export function canManageTemplates(user: User): boolean {
  return can(user, "settings.manage") || user.role === "SALES_MANAGER";
}

/** Danh mục & giá: Quản lý và Admin sửa sản phẩm / giá / NCC; Sales Manager chỉ xem; điều hành cùng sửa nhà cung cấp */
export function canViewCatalog(user: User): boolean {
  return user.active && user.role !== "MARKETING" && user.role !== "USER";
}
export function canManageCatalog(user: User): boolean {
  return can(user, "catalog.manage");
}
export function canEditSuppliers(user: User): boolean {
  return can(user, "catalog.manage") || (user.active && (user.role === "OPERATOR" || user.role === "OPS_MANAGER"));
}
/** NCC (D22): xem — mọi vai trò xem được danh mục; sales không thấy ngân hàng */
export function canViewSuppliers(user: User): boolean {
  return canViewCatalog(user);
}
/** Trạng thái NCC (duyệt nháp, ngưng, chặn), hợp đồng: Ops Manager + Quản lý / Quản trị */
export function canManageSupplierStatus(user: User): boolean {
  return can(user, "catalog.manage") || (user.active && user.role === "OPS_MANAGER");
}
/** Giá NCC (giá riêng của NCC, giá dịch vụ thuộc 1 NCC) + NCC ưu tiên: Ops Manager (người đàm phán) + Quản lý / Quản trị — D22 §9 */
export function canEditSupplierRates(user: User): boolean {
  return canManageSupplierStatus(user);
}
/** Sửa lưới lựa chọn × giá chuẩn + thêm lựa chọn của dịch vụ: Quản lý / Quản trị; dịch vụ thuộc 1 NCC (hạng phòng…) → thêm Ops Manager */
export function canEditServiceOptions(user: User, product: { supplierId?: string }): boolean {
  return canManageCatalog(user) || (!!product.supplierId && canEditSupplierRates(user));
}
/** Xe & tuyến (biểu giá nhà xe, so giá): như trang NCC — không cho Sales */
export function canViewTransport(user: User): boolean {
  return canViewSuppliers(user) && user.role !== "SALES" && user.role !== "SALES_MANAGER";
}
/** Import danh mục theo mẫu (D22 GĐ3): Quản lý / Quản trị */
export function canImportCatalog(user: User): boolean {
  return can(user, "catalog.manage");
}
/** Xuất danh mục theo mẫu: + Ops Manager, Kế toán (D22 §7) */
export function canExportCatalog(user: User): boolean {
  return can(user, "catalog.manage") || (user.active && (user.role === "OPS_MANAGER" || user.role === "ACCOUNTANT"));
}
/** Đổi mã NCC (mã dùng cho import / xuất): Quản lý / Quản trị */
export function canChangeSupplierCode(user: User): boolean {
  return can(user, "catalog.manage");
}
/** Tài khoản ngân hàng NCC: thêm / sửa / xác minh, xem đủ số — Kế toán + Quản lý / Quản trị */
export function canManageSupplierBank(user: User): boolean {
  return can(user, "catalog.manage") || (user.active && user.role === "ACCOUNTANT");
}
/** Xác minh tài khoản NCC: người khác người vừa nhập (tránh một mình đổi số rồi tự duyệt); Quản lý / Quản trị thì được cả hai việc */
export function canVerifySupplierBank(user: User, b: { enteredById?: string }): boolean {
  return canManageSupplierBank(user) && (b.enteredById !== user.id || canManageFunds(user));
}
/** Thấy tài khoản ngân hàng NCC (đã che số): điều hành, kế toán, quản lý — không cho sales */
export function canSeeSupplierBank(user: User): boolean {
  return canManageSupplierBank(user) || canEditSuppliers(user);
}
/** Thư viện đoạn nội dung chương trình (dùng khi soạn báo giá): giữ cho Sales Manager cùng Quản lý / Admin */
export function canManageContentBlocks(user: User): boolean {
  return can(user, "catalog.manage") || (user.active && user.role === "SALES_MANAGER");
}

/** Tour / chương trình mẫu: mọi vai trò xem (trừ Marketing, vì có giá vốn); Sales trở lên sửa */
export function canViewTours(user: User): boolean {
  return canViewCatalog(user);
}
export function canManageTours(user: User): boolean {
  return user.active && (user.role === "ADMIN" || isManagerRole(user.role) || user.role === "SALES_MANAGER" || user.role === "SALES");
}

/** Đưa ảnh vào kho ảnh tour (chương trình của báo giá / booking / tour mẫu): các vai trò soạn được chương trình */
export const canUploadTourImages = canManageTours;

/** Báo giá: sales phụ trách request + quản lý / Sales Manager / Admin soạn; ai xem được chuyến đi (trừ Marketing) thì xem */
export function canEditQuotes(user: User, r: Lead): boolean {
  if (!user.active || user.role === "MARKETING" || user.role === "OPERATOR") return false;
  return canEditRequest(user, r);
}
export function canViewQuotes(user: User, r: Lead, b?: Booking): boolean {
  return user.role !== "MARKETING" && canSeeTrip(user, r, b);
}

/** Chương trình của booking (soạn / gửi khách / đặt bản chính): sales phụ trách / quản lý — như sửa booking; điều hành chỉ xem */
export function canEditBookingQuotes(user: User, b: Booking): boolean {
  if (!user.active || user.role === "MARKETING" || user.role === "OPERATOR" || user.role === "OPS_MANAGER") return false;
  return canEditBookingSales(user, b);
}
export function canViewBookingQuotes(user: User, b: Booking): boolean {
  return user.role !== "MARKETING" && canSeeBooking(user, b);
}

/** Liên hệ khách từ app (soạn tin, gửi email): sales / quản lý — điều hành và Marketing không liên hệ khách (D20) */
export function canMessageCustomer(user: User): boolean {
  return user.active && user.role !== "OPERATOR" && user.role !== "OPS_MANAGER" && user.role !== "MARKETING" && user.role !== "USER";
}

/** Nối tay request ↔ booking (dữ liệu cũ chưa nối): quản lý bán hàng / quản lý / quản trị */
export function canLinkTrips(user: User): boolean {
  return can(user, "request.assign") && can(user, "booking.edit_any");
}

/** Lead từ kênh chat (Pancake): tạo request + gán sales, gắn hội thoại, bỏ qua — Sales Manager / Quản lý / Quản trị */
export function canManageChatLeads(user: User): boolean {
  return user.active && can(user, "request.assign") && user.role !== "MARKETING";
}

/**
 * Pancake chat: "ALL" = mọi hội thoại, chia cho sales (`canManageChatLeads`);
 * "MINE" = Sales chỉ thấy / xử lý hội thoại Pancake đang gán cho mình (qua bảng ghép nhân viên Pancake), request tạo ra giao cho chính mình.
 */
export function chatLeadScope(user: User): "ALL" | "MINE" | undefined {
  if (canManageChatLeads(user)) return "ALL";
  if (user.active && user.role === "SALES") return "MINE";
  return undefined;
}

/** Xem chat Pancake của chuyến đi: ai xem được chuyến đi (trừ Marketing) — điều hành chỉ xem */
export function canViewChat(user: User, r: Lead | undefined, b: Booking | undefined): boolean {
  return user.role !== "MARKETING" && canSeeTrip(user, r, b);
}

/**
 * Trả lời khách qua Pancake từ app: chỉ sales / quản lý bán hàng (điều hành, kế toán, marketing: không).
 * Hội thoại chưa gắn chuyến đi (trang Lead): Quản trị / Quản lý / Sales Manager.
 * Đã gắn: thêm sales phụ trách (hoặc sales hỗ trợ của booking).
 */
/**
 * Gắn / gỡ hội thoại Pancake với 1 chuyến đi: người xử lý lead (Sales Manager / Quản lý / Quản trị)
 * hoặc sales phụ trách request / booking (kể cả sales hỗ trợ). Điều hành, kế toán, marketing: không.
 */
export function canLinkChat(user: User, r?: Lead, b?: Booking): boolean {
  if (!user.active || !r) return false;
  if (canManageChatLeads(user)) return true;
  if (user.role !== "SALES") return false;
  return r.salesId === user.id || (!!b && (b.salesId === user.id || b.supportSalesId === user.id));
}

export function canReplyChat(user: User, r?: Lead, b?: Booking): boolean {
  if (!user.active) return false;
  if (user.role === "ADMIN" || user.role === "MANAGER" || user.role === "SALES_MANAGER") return true;
  if (user.role !== "SALES") return false;
  return (!!r && r.salesId === user.id) || (!!b && (b.salesId === user.id || b.supportSalesId === user.id));
}

/** Chuyển sales chính của booking (nghỉ việc, bàn giao): người chia sales sửa được mọi booking */
export const canReassignBookingSales = (user: User) => can(user, "request.assign") && can(user, "booking.edit_any");

/** Công việc (docs/TASKS.md): team mà người này thấy mọi việc. Sales chỉ thấy việc của mình nên không có team nào */
export function taskTeams(user: User): WorkTeam[] {
  if (!user.active) return [];
  if (user.role === "ADMIN" || isManagerRole(user.role)) return ["OPS", "SALES"];
  if (can(user, "ops.edit")) return ["OPS"];
  return user.role === "SALES_MANAGER" ? ["SALES"] : [];
}
/** Dùng được module Công việc: điều hành, sales, quản lý */
export const canUseTasks = (user: User): boolean => user.active && (user.role === "SALES" || taskTeams(user).length > 0);
/** Sửa, đổi trạng thái (và thấy ở trang Công việc): việc của team mình quản, việc giao cho mình, việc mình tạo */
export const canSeeTask = (user: User, t: Pick<WorkTask, "team" | "assigneeIds" | "createdBy">): boolean =>
  canUseTasks(user) && (taskTeams(user).includes(t.team) || t.assigneeIds.includes(user.id) || t.createdBy === user.id);
/** Cùng phụ trách booking (sales chính / hỗ trợ, điều hành, quản lý hai bên): xem hết việc của booking đó, kể cả của team kia. Chỉ xem, sửa vẫn theo canSeeTask */
export const canSeeTasksOf = (user: User, b: Booking): boolean => canUseTasks(user) && canEditTravellers(user, b);
/** Giao việc cho người khác, xoá việc người khác tạo: quản lý của team đó (Ops thấy mọi việc điều hành nhưng không giao) */
export const canManageTasks = (user: User, team: WorkTeam): boolean => user.role !== "OPERATOR" && taskTeams(user).includes(team);
export const canDeleteTask = (user: User, t: Pick<WorkTask, "team" | "createdBy">): boolean => canManageTasks(user, t.team) || (canUseTasks(user) && t.createdBy === user.id);
/** Người thuộc team đó và làm được việc của team (danh sách chọn; đổi team thì người không hợp bị bỏ) */
export const canTakeTask = (user: User, team: WorkTeam): boolean => (team === "OPS" ? isOpsTeam(user) : isSalesTeam(user));
