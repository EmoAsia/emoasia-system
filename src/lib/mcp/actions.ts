import { confirmHold, extendHold } from "@/app/actions/booking-hold";
import "server-only";
import { addServiceOption } from "@/app/actions/catalog-grid";
import { saveCity, saveContentBlock, savePrice, saveProduct } from "@/app/actions/catalog";
import { importChatToRequest, linkChat, moveChat } from "@/app/actions/chat-link";
import { syncChatHistory } from "@/app/actions/chat";
import { createLeadFromChat, setChatIgnored } from "@/app/actions/leads";
import { logMessage, saveTemplate } from "@/app/actions/messages";
import { markAllNotificationsRead } from "@/app/actions/notifications";
import { createBookingLink, saveRooms } from "@/app/actions/ops-docs";
import { createSupplierRequest, setFinalConfirmation, setOpsOwner } from "@/app/actions/ops";
import { fillPassports } from "@/app/actions/passports";
import { createQuote, declineQuote, saveQuote, sendQuote, shareQuote, type SaveQuoteInput } from "@/app/actions/quotes";
import { linkSupplierProduct, setPreferredSupplier, setYearCost } from "@/app/actions/rates";
import { addDocument, convertToBooking, createDirectBooking, linkRequestBooking, setRequestStatus, updateRequest } from "@/app/actions/requests";
import { assignResource, saveResource, shiftTour } from "@/app/actions/resources";
import { linkFreeTextSupplier, quickCreateSupplier, saveContact, saveContract, saveSupplier, setSupplierStatus } from "@/app/actions/suppliers";
import { createTour, duplicateTour, saveQuoteAsTour, saveTour, type SaveTourInput } from "@/app/actions/tours";
import { saveFlight } from "@/app/actions/trip-info";
import { saveFormItem } from "@/app/actions/booking-form";
import {
  addOpsLog, addTraveller, changeBookingCode, completeOps, reopenOps, saveService, sendToOps, updateBooking, updateGuestInfo,
  updateOpsInfo, updateTraveller, savePassports,
} from "@/app/actions/bookings";
import type { CatalogDB } from "@/lib/data/repo";
import type { PricingMode } from "@/lib/domain/quote-price";
import type { SupplierStatus, SupplierType } from "@/lib/domain/suppliers";
import { chatPrefill, defaultChatSource } from "@/lib/integrations/link";
import type { IgnoreReason } from "@/lib/inbox";
import { adsSource } from "@/lib/integrations/pancake";
import { actAs } from "@/lib/session";
import { ACTION_SPECS, buildForm, checkArgs, type ActionName, type ActionSpec, type Args } from "./action-specs";
import { hasHidden } from "./mask";
import { ToolError } from "./tools";
import { sql } from "@/lib/data/sql";

/**
 * Cầu nối AI → server action (docs/MCP.md): chạy đúng hàm của nút trên giao diện, dưới tên người dùng sở hữu token (`actAs`),
 * nên cùng quy tắc nghiệp vụ, cùng kiểm quyền, cùng nhật ký. Danh mục + tham số: action-specs.ts.
 */

const S = (v: unknown) => (typeof v === "string" ? v : "");
const O = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const st = {};
type Run = (a: Args, form: FormData) => Promise<unknown>;

const RUN: Record<ActionName, Run> = {
  update_request: (a, f) => updateRequest(S(a.requestId), st, f),
  set_request_status: (a, f) => setRequestStatus(S(a.requestId), st, f),
  add_document: (a, f) => addDocument({ requestId: O(a.requestId), bookingId: O(a.bookingId) }, st, f),
  convert_to_booking: (a, f) => convertToBooking(S(a.requestId), st, f),
  create_direct_booking: (_, f) => createDirectBooking(st, f),
  confirm_booking_hold: (a) => confirmHold(S(a.bookingId)),
  extend_booking_hold: (a, f) => extendHold(S(a.bookingId), st, f),
  link_request_booking: (a) => linkRequestBooking(S(a.requestId), S(a.bookingId)),

  update_booking: (a, f) => updateBooking(S(a.bookingId), st, f),
  change_booking_code: (a, f) => changeBookingCode(S(a.bookingId), st, f),
  send_to_ops: (a) => sendToOps(S(a.bookingId), S(a.ownerId)),
  update_guest_info: (a, f) => updateGuestInfo(S(a.bookingId), st, f),
  add_traveller: (a, f) => addTraveller(S(a.bookingId), st, f),
  update_traveller: (a, f) => updateTraveller(S(a.bookingId), S(a.travellerId), st, f),
  save_travellers: (a) => savePassports(S(a.bookingId), a.travellers),
  fill_passports: (a) => fillPassports(S(a.bookingId), O(a.folder), O(a.source)),
  save_rooms: (a) => saveRooms(S(a.bookingId), (a.rooms ?? {}) as Record<string, string>),
  save_flight: (a, f) => saveFlight(S(a.bookingId), O(a.flightId) ?? null, st, f),
  save_service_request: (a, f) => saveFormItem(S(a.bookingId), O(a.serviceId) ?? null, st, f),

  save_service: (a, f) => saveService(S(a.bookingId), O(a.serviceId) ?? null, st, f),
  update_ops_info: (a, f) => updateOpsInfo(S(a.bookingId), st, f),
  add_ops_log: (a, f) => addOpsLog(S(a.bookingId), st, f),
  set_ops_owner: (a) => setOpsOwner(S(a.bookingId), S(a.ownerId)),
  complete_ops: (a) => completeOps(S(a.bookingId), { zeroOk: a.zeroOk === true }),
  reopen_ops: (a, f) => reopenOps(S(a.bookingId), st, f),
  set_final_confirmation: (a) => setFinalConfirmation(S(a.bookingId), a.sent === true),
  create_supplier_request: (a) => createSupplierRequest(S(a.bookingId), S(a.supplierKey)),
  create_booking_link: (a) => createBookingLink(S(a.bookingId), a.kind === "guide" ? "guide" : "voucher"),
  assign_resource: (a, f) => assignResource(S(a.bookingId), st, f),
  shift_tour: (a, f) => shiftTour(S(a.bookingId), st, f),

  create_quote: (a) => createQuote(a.bookingId ? { bookingId: S(a.bookingId) } : { requestId: S(a.requestId) }, O(a.fromId), O(a.mode) as PricingMode | undefined),
  save_quote: (a) => saveQuote(S(a.quoteId), a.input as SaveQuoteInput),
  send_quote: (a) => sendQuote(S(a.quoteId)),
  decline_quote: (a) => declineQuote(S(a.quoteId)),
  share_quote: (a) => shareQuote(S(a.quoteId)),
  create_tour: () => createTour(),
  save_tour: (a) => saveTour(S(a.tourId), a.input as SaveTourInput),
  duplicate_tour: (a) => duplicateTour(S(a.tourId)),
  save_quote_as_tour: (a) => saveQuoteAsTour(S(a.quoteId), S(a.name)),

  save_product: (a, f) => saveProduct(O(a.productId), st, f),
  save_price: (a, f) => savePrice(S(a.productId), O(a.priceId), st, f),
  add_service_option: (a) => addServiceOption(S(a.fromId), S(a.label), a.copyPrices === true),
  save_content_block: (a, f) => saveContentBlock(O(a.blockId), st, f),
  create_city: (_, f) => saveCity(undefined, st, f),
  link_supplier_product: (a) => linkSupplierProduct({ supplierId: S(a.supplierId), productId: S(a.productId), preferred: a.preferred === true, supplierRef: O(a.supplierRef) }),
  set_preferred_supplier: (a) => setPreferredSupplier(S(a.linkId), a.preferred === true),
  set_supplier_cost: (a) => setYearCost({ supplierId: S(a.supplierId), productId: S(a.productId), year: a.year ? Number(a.year) : undefined, cost: Number(a.cost) }),

  save_supplier: (a, f) => saveSupplier(O(a.supplierId), st, f),
  quick_create_supplier: (a) => quickCreateSupplier({ name: S(a.name), type: S(a.type), cityId: O(a.cityId), phone: O(a.phone), force: a.force === true }),
  set_supplier_status: (a) => setSupplierStatus(S(a.supplierId), S(a.status) as SupplierStatus),
  create_supplier_contact: (a, f) => saveContact(S(a.supplierId), null, st, f),
  create_supplier_contract: (a, f) => saveContract(S(a.supplierId), null, st, f),
  link_free_text_supplier: (a) => linkFreeTextSupplier(S(a.name), S(a.supplierId), O(a.type) as SupplierType | undefined),
  save_resource: (a, f) => saveResource(O(a.resourceId), st, f),

  create_lead_from_chat: (a, f) => createLeadFromChat(S(a.conversationId), st, f),
  link_chat: (a) => linkChat(S(a.conversationId), S(a.requestId)),
  move_chat: (a) => moveChat(S(a.conversationId), S(a.requestRef)),
  import_chat_to_request: (a) => importChatToRequest(S(a.requestId), S(a.input)),
  set_chat_ignored: (a) => setChatIgnored(S(a.conversationId), a.ignored === true, O(a.reason) as IgnoreReason | undefined),
  sync_chat_history: (a) => syncChatHistory(S(a.conversationId)),
  save_template: (a, f) => saveTemplate(O(a.templateId), st, f),
  log_message: (a) =>
    logMessage({ requestId: O(a.requestId), bookingId: O(a.bookingId), templateId: O(a.templateId), channel: S(a.channel) as "WHATSAPP" | "EMAIL" | "COPY", body: S(a.body) }),
  mark_all_notifications_read: () => markAllNotificationsRead(),
};

/** Next.js `redirect()` / `notFound()` ném lỗi có digest — đổi thành kết quả */
function navigation(e: unknown): { redirectTo?: string; notFound?: boolean } | null {
  const digest = (e as { digest?: unknown })?.digest;
  if (typeof digest !== "string") return null;
  if (digest.startsWith("NEXT_REDIRECT")) return { redirectTo: digest.split(";")[2] };
  if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404") || digest === "NEXT_NOT_FOUND") return { notFound: true };
  return null;
}

/**
 * Form tạo request ở Pancake Leads điền sẵn từ hội thoại; AI không thấy SĐT / email (bị che) nên phải lấy ở đây,
 * không thì request thiếu liên hệ và tạo trùng khách. Quyền trên hội thoại do action kiểm.
 */
async function leadPrefill(d: CatalogDB, conversationId: string): Promise<Record<string, unknown> | undefined> {
  const c = /^[0-9a-f-]{36}$/i.test(conversationId) ? await chatPrefill(conversationId) : null;
  if (!c) return undefined;
  const sources = d.settings.requestSources;
  return {
    customerName: c.customerName, phone: c.phone, email: c.email, customerNotes: c.customerNotes, receivedAt: c.receivedAt, adId: c.adId,
    source: (c.adId ? adsSource(sources) : undefined) ?? defaultChatSource(sources, c.platform),
  };
}

export interface RunActionInput {
  action: string;
  args?: Args;
  fields?: Record<string, unknown>;
}

/** Chạy 1 action thay người dùng `userId`; lỗi nghiệp vụ / quyền → ToolError (câu báo như giao diện) */
export async function runAction(userId: string, d: CatalogDB, baseUrl: string, input: RunActionInput) {
  const name = input.action as ActionName;
  const spec = ACTION_SPECS[name];
  if (!spec) throw new ToolError(`Không có action "${input.action}" — xem list_actions`);
  const a = input.args ?? {};
  const fields = input.fields ?? {};
  const bad = checkArgs(spec, a, fields);
  if (bad) throw new ToolError(bad);
  if (hasHidden(a) || hasHidden(fields)) throw new ToolError("Nội dung gửi lên có chỗ đã ẩn ([SĐT ẩn], [email ẩn], [hộ chiếu ẩn]), ghi lại sẽ mất số thật: bỏ ô đó ra, hoặc để người dùng sửa trong app");
  const prefill = name === "create_lead_from_chat" ? await leadPrefill(d, S(a.conversationId)) : (spec as ActionSpec).prefill?.(d, a, fields);
  const form = buildForm(spec, prefill, fields);

  let out: unknown;
  try {
    out = await actAs(userId, () => RUN[name](a, form));
  } catch (e) {
    const nav = navigation(e);
    if (!nav) throw e;
    if (nav.notFound) throw new ToolError("Không tìm thấy (hoặc bạn không có quyền)");
    // Chuyển tới trang vừa tạo là đã ghi; về trang đăng nhập / đổi mật khẩu (requireUser) là chưa làm gì
    if (!nav.redirectTo || /^\/(login|change-password)\b/.test(nav.redirectTo)) throw new ToolError("Chưa làm được: người dùng cần đăng nhập lại (hoặc đổi mật khẩu tạm) trong app trước");
    out = { ok: true, url: baseUrl.replace(/\/$/, "") + nav.redirectTo };
    // Tool sau (price_sheet, set_quote_services) cần id, url chỉ có số bản
    if (name === "create_quote") {
      const [q] = await (await sql()).query<{ id: string }>(`SELECT id FROM app.quote WHERE ${a.bookingId ? "booking_id" : "request_id"} = $1::uuid ORDER BY revision DESC LIMIT 1`, [S(a.bookingId ?? a.requestId)]);
      if (q) out = { ...(out as object), quoteId: q.id };
    }
  }
  const r = (out ?? { ok: true }) as { error?: string; fieldErrors?: Record<string, string> } & Record<string, unknown>;
  if (r.fieldErrors && Object.keys(r.fieldErrors).length) {
    throw new ToolError(`Dữ liệu chưa hợp lệ: ${Object.entries(r.fieldErrors).map(([k, v]) => `${k}: ${v}`).join("; ")}`);
  }
  if (r.error) throw new ToolError(r.error);
  return { ok: true, action: name, ...r };
}
