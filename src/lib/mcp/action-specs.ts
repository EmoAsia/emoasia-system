import { CHANNELS } from "@/lib/domain/channel";
import { LOST_CODES, LOST_LABEL } from "../domain/lost";
import { paxText } from "../domain/pax-range";
import { payeeKey } from "@/lib/domain/suppliers";
import type { CatalogDB } from "../data/repo";
import { DAY_TYPES, PRICE_PAX_TYPES, PRODUCT_CATEGORIES, REGIONS, SEASONS, UNITS } from "../domain/catalog";
import { FLIGHT_BOOKED_BY, FLIGHT_DIRECTIONS } from "../domain/flights";
import { SERVICE_REQUEST_CATEGORIES, hotelRooms } from "../domain/ops";
import { PRICING_MODES } from "../domain/quote-price";
import { RESOURCE_KINDS } from "../domain/resources";
import { CONTACT_ROLES, PAYMENT_METHODS, SUPPLIER_STATUSES, SUPPLIER_TYPES } from "../domain/suppliers";
import { DOCUMENT_KINDS, REQUEST_STATUSES, SERVICE_CATEGORIES, SERVICE_STATUSES, VAT_OPTIONS, VISA_STATUSES } from "../domain/types";

/**
 * Danh mục thao tác ghi AI gọi được qua `run_action` (docs/MCP.md "Cầu nối action").
 * Mỗi mục = đúng 1 server action của giao diện (src/lib/mcp/actions.ts), chạy dưới tên người dùng sở hữu token → cùng quy tắc, cùng kiểm quyền.
 * Không có ở đây (Quản trị đã chọn loại trừ): quản trị hệ thống, tiền (thu / chi, sổ quỹ, trả NCC, invoice, quyết toán),
 * xoá / huỷ, nhân sự & lương; cùng các thao tác gửi ra ngoài (trả lời khách qua Pancake) và thao tác hàng loạt.
 *
 * `fields` = ô của form trên giao diện. Thao tác sửa có `prefill`: lấy giá trị hiện tại rồi ghép trường AI gửi lên,
 * để trường AI không nhắc tới giữ nguyên (form giao diện luôn gửi đủ ô).
 */

export interface FieldSpec {
  name: string;
  hint?: string;
  values?: readonly string[];
  required?: boolean;
  /** Nhiều giá trị (mảng) */
  multi?: boolean;
  /** Ô tick: true / false */
  flag?: boolean;
  /** Ô tick mà form tạo mới tick sẵn (vd. Đang dùng): AI không nhắc tới khi tạo mới → bật */
  defaultOn?: boolean;
  /** Không có giá trị thì không gửi ô này (thay vì gửi rỗng) → action tự lấy mặc định, vd. tiền tệ, số lượng */
  auto?: boolean;
  /** Ô ẩn form gửi kèm để action biết form có ô này (vd. bỏ tick hết thành phố ≠ không có ô thành phố) */
  marker?: string;
}
export interface ArgSpec {
  name: string;
  hint: string;
  required?: boolean;
  /** Kiểu: chuỗi (mặc định), số, true/false, đối tượng / mảng JSON */
  type?: "string" | "number" | "boolean" | "json";
  values?: readonly string[];
}
export type Args = Record<string, unknown>;
type Rec = Record<string, unknown>;

export interface ActionSpec {
  group: string;
  desc: string;
  args?: ArgSpec[];
  fields?: FieldSpec[];
  /** Giá trị hiện tại của form (thao tác sửa) — undefined khi tạo mới / không tìm thấy (action tự báo lỗi) */
  prefill?: (d: CatalogDB, a: Args, fields: Rec) => Rec | undefined;
  /** Chặn thêm (ngoài quyền của action): trả câu lỗi */
  deny?: (a: Args, fields: Rec) => string | null;
}

const f = (name: string, hint?: string, x: Omit<FieldSpec, "name" | "hint"> = {}): FieldSpec => ({ name, hint, ...x });
const req = (name: string, hint?: string, x: Omit<FieldSpec, "name" | "hint"> = {}): FieldSpec => f(name, hint, { ...x, required: true });
const arg = (name: string, hint: string, x: Omit<ArgSpec, "name" | "hint"> = {}): ArgSpec => ({ name, hint, required: true, ...x });
const opt = (name: string, hint: string, x: Omit<ArgSpec, "name" | "hint"> = {}): ArgSpec => ({ name, hint, ...x });

const DATE = "YYYY-MM-DD";
const pick = (rec: object | undefined, names: readonly string[]): Rec | undefined =>
  rec ? Object.fromEntries(names.map((n) => [n, (rec as Rec)[n]]).filter(([, v]) => v !== undefined && v !== null)) : undefined;
const names = (fs: FieldSpec[]) => fs.map((x) => x.name);
const s = (v: unknown) => (typeof v === "string" ? v : "");
const NO_CANCEL = (field: string) => (_: Args, v: Rec) => (v[field] === "CANCELLED" ? "AI không được huỷ — huỷ trong app" : null);

// ---------------------------------------------------------------- các form dùng chung
const REQUEST_FIELDS = [
  req("customerName"), f("salesId", "id người dùng (list_items kind=staff)"), f("code", "mã request"), f("email"), f("phone"),
  f("nationality", "vd. Australia"), f("refPackage", "tour / gói khách tham khảo"), f("tourProductId", "id tour mẫu (list_items kind=tours)"),
  f("travelDateText", "thời gian đi dạng chữ"), f("travelStart", DATE), f("pax", 'số khách, hoặc khoảng "4-6"'), f("days", "số ngày"),
  f("source", "nguồn — trong danh sách nguồn của công ty"), f("channel", "kênh bán: B2C | B2B | OTA (bỏ trống = giữ)", { values: CHANNELS, auto: true }), f("partnerId", "id hồ sơ đại lý, chỉ khi B2B", { auto: true }), f("customerNotes", "yêu cầu của khách"), f("receivedAt", DATE),
];
const CONVERT_FIELDS = [
  req("code", "mã booking (≥ 5 ký tự)"), req("customerName"), req("startDate", DATE), req("endDate", DATE), req("closedAt", `ngày chốt ${DATE}`),
  req("adults", "người lớn (mốc tuổi ở Thông số kinh doanh)"), f("children", "trẻ em"), f("infants", "em bé, không tính vào số khách"), f("currency", "tiền tệ giá bán: USD | VND (bỏ trống = VND)", { auto: true }), f("fxRate", "tỷ giá VND / 1 USD khi currency = USD (bỏ trống = theo Thông số)"), f("landTourVN", "giá land tour VN (theo currency); 3 ô giá phải có ít nhất một ô > 0"), f("landTourIntl", "giá tour nước ngoài (theo currency)"), f("airfare", "vé máy bay (theo currency)"),
  f("supportSalesId", "id sales hỗ trợ"), f("nationality"), f("quoteId", "id báo giá khách chốt"),
  f("holdUntil", `chỉ giữ chỗ tới ngày ${DATE} (không sau ngày đến): chưa tính doanh số; trống = chốt luôn`),
];
const BOOKING_FIELDS = [
  req("code"), req("customerName"), f("phone"), f("email"), f("nationality"), req("startDate", DATE), req("endDate", DATE), req("closedAt", DATE),
  req("adults", "người lớn"), f("children", "trẻ em"), f("infants", "em bé (bỏ trống = giữ)", { auto: true }), f("currency", "USD | VND (bỏ trống = giữ)", { auto: true }), f("fxRate", "VND / 1 USD"), f("landTourVN"), f("landTourIntl"), f("airfare"), f("salesId", "sales chính — chỉ người chia sales đổi được"), f("supportSalesId"), f("channel", "kênh bán: B2C | B2B | OTA (bỏ trống = giữ)", { values: CHANNELS, auto: true }), f("partnerId", "id hồ sơ đại lý, chỉ khi B2B", { auto: true }), f("note"),
];
const TRAVELLER_FIELDS = [
  req("name"), f("sex"), f("dob", DATE), f("passportNo"), f("nationality"), f("passportIssued", "ngày cấp hộ chiếu, YYYY-MM-DD"), f("passportExpiry", DATE), f("note"), f("room"),
  f("visaStatus", undefined, { values: VISA_STATUSES }),
];
const FLIGHT_FIELDS = [
  req("direction", undefined, { values: FLIGHT_DIRECTIONS }), req("flightNo"), req("depAirport", "mã sân bay"), req("arrAirport"),
  req("depDate", DATE), req("depTime", "HH:MM"), req("arrDate", DATE), req("arrTime", "HH:MM"),
  f("travellerIds", "id khách đi chuyến này; trống = cả đoàn", { multi: true }), f("bookedBy", undefined, { values: FLIGHT_BOOKED_BY }), f("pnr"), f("note"),
];
const SERVICE_FIELDS = [
  req("category", undefined, { values: SERVICE_CATEGORIES }), req("description"), f("supplierName"), f("supplierId", "id NCC, hoặc guide:<id guide> (list_items kind=resources) khi guide làm / mua hộ"), f("productId", "id dịch vụ danh mục"),
  f("region", "bỏ trống = app tự suy theo dịch vụ / NCC", { auto: true }), f("date", DATE), f("checkOut", DATE), f("startTime", "giờ đón / bắt đầu, HH:MM"), f("detail"), req("status", "không dùng CANCELLED", { values: SERVICE_STATUSES }), f("bookingRef"), f("contactInfo"), f("driverInfo", "dòng xe: lái xe, SĐT, biển số"),
  f("unitPrice", "đơn giá vốn"), f("quantity", "bỏ trống = 1; khách sạn: số phòng × số đêm (hoặc gửi units = số phòng)", { auto: true }), f("units", "khách sạn: số phòng, app nhân số đêm"), f("selfBooked", "khách tự đặt: không NCC, không tính tiền", { flag: true, marker: "selfBookedField" }), f("vat", undefined, { values: VAT_OPTIONS }), f("note"), f("holdUntil", DATE), f("depositDue", DATE),
  f("replaceImportCost", "thay giá vốn import cũ", { flag: true }),
];
const SERVICE_REQUEST_FIELDS = [
  req("category", undefined, { values: SERVICE_REQUEST_CATEGORIES }), req("description"), f("region"), f("date", DATE), f("checkOut", DATE), f("startTime", "giờ đón / bắt đầu, HH:MM"),
  f("detail"), f("note"), f("units", "khách sạn: số phòng; tour ghép / vé: số khách; xe: số xe; guide: số ngày (bỏ trống = 1)", { auto: true }),
];
const PRODUCT_FIELDS = [
  req("category", undefined, { values: PRODUCT_CATEGORIES }), f("region", undefined, { values: REGIONS }), req("name"), req("unit", undefined, { values: UNITS }),
  f("vehicle"), f("km"), f("supplierId"), f("ruleNote"), f("descriptionEn"), f("active", undefined, { flag: true, defaultOn: true }), f("code"), f("serviceCode"),
  f("optionLabel"), f("nameEn"), f("vehicleSeats"), f("cityIds", "id thành phố (list_items kind=cities)", { multi: true, marker: "cityForm" }),
];
const PRICE_FIELDS = [
  req("season", undefined, { values: SEASONS }), req("validFrom", DATE), req("validTo", DATE), req("dayType", undefined, { values: DAY_TYPES }),
  f("minPax"), f("maxPax"), req("cost", "giá vốn"), f("note"), f("currency", undefined, { values: ["VND", "USD"], auto: true }), f("paxType", undefined, { values: PRICE_PAX_TYPES, auto: true }),
  f("vatIncluded", undefined, { values: ["", "yes", "no"] }), f("contractId"), f("supplierId", "giá riêng của NCC; trống = giá chuẩn"),
];
const SUPPLIER_FIELDS = [
  req("name"), f("code"), f("legalName"), f("taxCode"), f("address"), f("website"), f("paymentTerms"), f("note"), f("cityId"),
  f("currency", undefined, { values: ["VND", "USD"], auto: true }), f("paymentMethod", undefined, { values: PAYMENT_METHODS }), f("paymentDays"), f("depositPct"),
  f("rating", "1–5"), f("star", "Hạng sao 1–6"), f("status", undefined, { values: SUPPLIER_STATUSES, auto: true }), req("types", undefined, { values: SUPPLIER_TYPES, multi: true }),
];
const RESOURCE_FIELDS = [
  req("kind", undefined, { values: RESOURCE_KINDS }), req("name"), f("phone"), f("region"), f("languages"), f("vehicle"), f("note"), f("dailyRate"),
  f("active", undefined, { flag: true, defaultOn: true }),
];
const BLOCK_FIELDS = [
  req("kind", undefined, { values: ["INCLUDED", "EXCLUDED", "BEFORE_YOU_GO", "POLICY"] }), req("title"), req("bodyEn"), req("sort"),
  f("isDefault", undefined, { flag: true }), f("active", undefined, { flag: true, defaultOn: true }),
];
const TEMPLATE_FIELDS = [
  req("name"), f("stage", undefined, { values: ["", "LEAD", "QUOTE", "WON", "OPS", "TRAVELING", "DONE"] }), f("subject"), req("body"), req("sort"),
  f("active", undefined, { flag: true, defaultOn: true }),
];
const LEAD_FIELDS = [
  req("customerName"), req("salesId"), f("code", "mã request (bỏ trống = tự sinh)"), f("email"), f("phone"), f("nationality"), f("refPackage", "tour / gói khách tham khảo"),
  f("tourProductId", "id tour mẫu (list_items kind=tours)"), f("travelDateText"), f("travelStart", DATE), f("pax"), f("days"),
  f("source"), f("customerNotes"), f("note", "ghi chú nội bộ đầu tiên"), f("receivedAt", DATE), f("adId", "Ads ID quảng cáo"),
];

const requestId = arg("requestId", "id request");
const bookingId = arg("bookingId", "id booking");
const byId = <T extends { id: string }>(xs: T[], id: unknown) => xs.find((x) => x.id === id);

// ---------------------------------------------------------------- danh mục
export const ACTION_SPECS = {
  // ---- Request
  update_request: {
    group: "Request", desc: "Sửa thông tin request (như form Sửa request).", args: [requestId], fields: REQUEST_FIELDS,
    // Quốc tịch nằm ở hồ sơ khách (form Sửa request cũng lấy từ đó) — thiếu thì ô gửi rỗng, action xoá quốc tịch của khách
    prefill: (d, a) => {
      const r = byId(d.requests, a.requestId);
      return pick(r && { ...r, pax: paxText(r) || undefined, nationality: byId(d.customers, r.customerId)?.nationality ?? r.nationality }, names(REQUEST_FIELDS));
    },
  },
  set_request_status: {
    group: "Request", desc: "Đổi trạng thái request (Đã liên hệ, Không chốt + lý do, mở lại, hẹn follow-up).", args: [requestId],
    fields: [req("status", undefined, { values: REQUEST_STATUSES }), f("lostCode", `nhóm lý do khi LOST: ${LOST_CODES.map((x) => `${x} = ${LOST_LABEL[x]}`).join(", ")}`, { values: LOST_CODES }), f("lostReason", "ghi chú thêm"), f("nextFollowUpAt", `${DATE}; bỏ trống = giữ hẹn cũ (chuyển sang Đã báo giá: tự dời nếu đã qua)`)],
    prefill: (d, a) => pick(byId(d.requests, a.requestId), ["status", "lostCode", "lostReason"]),
  },
  add_document: {
    group: "Request", desc: "Thêm link tài liệu vào request hoặc booking.",
    args: [opt("requestId", "id request"), opt("bookingId", "id booking")],
    fields: [req("kind", undefined, { values: DOCUMENT_KINDS }), f("label"), req("url")],
  },
  convert_to_booking: { group: "Request", desc: "Chốt request thành booking. Lấy giá từ báo giá: quoteId là RV đã gửi khách hoặc khách đã chốt.", args: [requestId], fields: [...CONVERT_FIELDS, f("salesId", "sales phụ trách — chỉ khi request chưa chia sales")] },
  create_direct_booking: {
    group: "Request", desc: "Tạo booking trực tiếp (không qua request).",
    fields: [...CONVERT_FIELDS, f("phone"), f("email"), req("source"), f("channel", "kênh bán: B2C | B2B | OTA (bỏ trống = theo nguồn)", { values: CHANNELS, auto: true }), f("partnerId", "id hồ sơ đại lý, chỉ khi B2B", { auto: true }), f("salesId")],
  },
  link_request_booking: { group: "Request", desc: "Nối request với booking có sẵn.", args: [requestId, bookingId] },

  // ---- Booking
  confirm_booking_hold: { group: "Booking", desc: "Chốt booking đang giữ chỗ (khách đồng ý, chưa cọc): ngày chốt = hôm nay, tính doanh số.", args: [bookingId] },
  extend_booking_hold: { group: "Booking", desc: "Đổi hạn giữ chỗ của booking.", args: [bookingId], fields: [req("holdUntil", DATE)] },
  update_booking: {
    group: "Booking", desc: "Sửa thông tin booking (như form Sửa booking). Đổi ngày đến + ngày về: dịch vụ, Booking form, chương trình, phân công dời theo, dịch vụ đã đặt về Chưa đặt; chỉ đổi ngày đến thì giữ ngày dịch vụ (shift = 1 để dời).", args: [bookingId], fields: [...BOOKING_FIELDS, f("shift", "đổi ngày đến: 1 = dời dịch vụ theo, 0 = giữ ngày; bỏ trống = tự suy", { values: ["1", "0"], auto: true })],
    prefill: (d, a) => pick(byId(d.bookings, a.bookingId), names(BOOKING_FIELDS)),
  },
  change_booking_code: { group: "Booking", desc: "Đổi mã booking.", args: [bookingId], fields: [req("code")] },
  send_to_ops: { group: "Booking", desc: "Gửi booking cho điều hành (khoá code, báo người phụ trách).", args: [bookingId, arg("ownerId", "id người team Ops phụ trách")] },
  update_guest_info: {
    group: "Booking", desc: "Thông tin khách cho điều hành: chuyến bay (chữ), visa, ăn uống, ghi chú khác.", args: [bookingId],
    fields: [f("flightsInfo"), f("visaInfo"), f("dietary"), f("otherNotes")],
    prefill: (d, a) => pick(byId(d.bookings, a.bookingId), ["flightsInfo", "visaInfo", "dietary", "otherNotes"]),
  },
  add_traveller: { group: "Khách & bay", desc: "Thêm khách vào danh sách đoàn.", args: [bookingId], fields: TRAVELLER_FIELDS },
  update_traveller: {
    group: "Khách & bay", desc: "Sửa thông tin 1 khách trong đoàn.", args: [bookingId, arg("travellerId", "id khách (get_booking → travellers)")], fields: TRAVELLER_FIELDS,
    prefill: (d, a) => pick(byId(d.travellers, a.travellerId), names(TRAVELLER_FIELDS)),
  },
  save_travellers: {
    group: "Khách & bay",
    desc: "Lưu nhiều khách của đoàn một lần (tối đa 200): có travellerId = điền vào khách đó, không có = thêm khách. Ô trống không xoá thông tin cũ; ô có giá trị ghi đè. Trùng số hộ chiếu với khách khác trong đoàn thì bỏ qua, tên nằm trong skipped.",
    args: [bookingId, arg("travellers", "mảng { travellerId?, name, sex: M | F, dob, passportNo, nationality, passportIssued, passportExpiry }, ngày YYYY-MM-DD", { type: "json" })],
  },
  fill_passports: {
    group: "Khách & bay",
    desc: "App tự đọc hộ chiếu rồi lưu vào danh sách đoàn: từ thư mục Drive của tour, hoặc source = chat: ảnh / PDF khách gửi trong hội thoại Pancake gắn với chuyến (mới trước, bỏ qua ảnh không phải hộ chiếu, dừng khi cả đoàn có hộ chiếu). Chỉ lưu bản khớp mã MRZ và chắc chắn là ai; chỉ trả số lượng, không trả tên / số hộ chiếu. Tốn tiền Claude API theo số file. Mỗi lần đọc tối đa 5 file: remaining > 0 thì gọi lại, và dừng khi remaining = 0 hoặc read = 0. review = cần người xem ở nút Đọc hộ chiếu (unclear: ô chưa chắc; expired: hết hạn trước ngày đi; maybeSame: có thể trùng khách có sẵn; otherPassport: khách đã có số hộ chiếu khác; full: đoàn đã đủ người). Có folders = không thấy thư mục đúng code tour: hỏi người dùng chọn, không tự chọn. Nguồn chat: reviewAt = giờ gửi (UTC) của tin có hộ chiếu cần xem, người dùng mở mục Chat lấy ảnh rồi tải lên ở nút Đọc hộ chiếu; unavailable = ảnh hết hạn, gọi sync_chat_history rồi thử lại. Lưu xong nhắc người dùng soát ngày cấp và middle name trước khi đặt vé.",
    args: [bookingId, opt("folder", "id thư mục trong folders của lần gọi trước, người dùng đã chọn (chỉ với Drive)"), opt("source", "bỏ trống = drive; chat = ảnh khách gửi qua Pancake", { values: ["drive", "chat"] })],
  },
  save_rooms: {
    group: "Khách & bay", desc: "Xếp phòng: { travellerId: \"số / tên phòng\" }.", args: [bookingId, arg("rooms", "đối tượng travellerId → phòng", { type: "json" })],
  },
  save_flight: {
    group: "Khách & bay", desc: "Thêm (bỏ trống flightId) hoặc sửa chuyến bay của đoàn.", args: [bookingId, opt("flightId", "id chuyến bay để sửa")], fields: FLIGHT_FIELDS,
    prefill: (d, a) => (a.flightId ? pick(byId(d.flights, a.flightId), names(FLIGHT_FIELDS)) : undefined),
  },
  save_service_request: {
    group: "Khách & bay", desc: "Sales thêm / sửa 1 dòng Booking form (điều hành nhận khi sales Gửi cập nhật).", args: [bookingId, opt("serviceId", "id dòng Booking form để sửa (dòng nháp)")], fields: SERVICE_REQUEST_FIELDS,
  },

  // ---- Điều hành
  save_service: {
    group: "Điều hành", desc: "Thêm (bỏ trống serviceId) hoặc sửa dịch vụ trong phiếu điều tour (không huỷ được qua AI).",
    args: [bookingId, opt("serviceId", "id dịch vụ để sửa")], fields: SERVICE_FIELDS, deny: NO_CANCEL("status"),
    prefill: (d, a, fields) => {
      if (!a.serviceId) return undefined;
      const sv = byId(d.services, a.serviceId);
      // Khách sạn: form gửi số phòng, app nhân số đêm → đổi ngày thì số đêm tính lại (AI gửi thẳng quantity / đổi loại thì theo AI)
      const rooms = sv && fields.quantity === undefined && fields.category === undefined ? hotelRooms(sv)?.rooms : undefined;
      // Dòng gắn guide: gửi lại `guide:<id>` để sửa ô khác không làm mất guide. Vùng không gửi lại (form không có ô này) để app tự suy khi đổi dịch vụ
      return pick(sv && { ...sv, supplierId: payeeKey(sv), units: rooms }, names(SERVICE_FIELDS).filter((x) => x !== "replaceImportCost" && x !== "region"));
    },
  },
  update_ops_info: {
    group: "Điều hành", desc: "Thông tin điều hành: tình trạng BKK, cut-off, ghi chú VAT.", args: [bookingId],
    fields: [f("bkkStatus"), f("cutOffDate", DATE), f("vatNote")],
    prefill: (d, a) => pick(byId(d.bookings, a.bookingId), ["bkkStatus", "cutOffDate", "vatNote"]),
  },
  add_ops_log: { group: "Điều hành", desc: "Ghi nhật ký điều hành.", args: [bookingId], fields: [req("content")] },
  set_ops_owner: { group: "Điều hành", desc: "Đổi người điều hành phụ trách.", args: [bookingId, arg("ownerId", "id người team Ops")] },
  complete_ops: { group: "Điều hành", desc: "Hoàn tất tour (tour đã kết thúc): chốt doanh thu / chi phí, khoá phiếu điều tour. Điều hành phụ trách, Ops Manager, Quản lý. Còn dịch vụ giá 0 thì báo lỗi: hỏi lại người dùng, đúng là miễn phí / đã gồm mới gửi zeroOk.", args: [bookingId, opt("zeroOk", "true: đã xác nhận các dịch vụ giá 0 là miễn phí / đã gồm", { type: "boolean" })] },
  reopen_ops: { group: "Điều hành", desc: "Mở lại tour đã hoàn tất (điều hành phụ trách, Ops Manager, Quản lý), bắt buộc lý do.", args: [bookingId], fields: [req("reason")] },
  set_final_confirmation: { group: "Điều hành", desc: "Đánh dấu đã / chưa gửi xác nhận cuối cho khách.", args: [bookingId, arg("sent", "true / false", { type: "boolean" })] },
  create_supplier_request: {
    group: "Điều hành", desc: "Tạo link NCC xác nhận dịch vụ (không tự gửi NCC).", args: [bookingId, arg("supplierKey", "id NCC của dịch vụ, hoặc \"name:<tên NCC viết thường>\" khi dịch vụ chỉ ghi tên NCC")],
  },
  create_booking_link: { group: "Điều hành", desc: "Tạo link voucher / phiếu guide.", args: [bookingId, arg("kind", "voucher | guide", { values: ["voucher", "guide"] })] },
  assign_resource: {
    group: "Điều hành", desc: "Phân công guide / tài xế cho booking.", args: [bookingId],
    fields: [req("resourceId", "id guide / tài xế (list_items kind=resources)"), req("dateFrom", DATE), req("dateTo", DATE), f("note")],
  },
  shift_tour: { group: "Điều hành", desc: "Dời cả tour sang ngày đến mới, giữ số ngày: dịch vụ, Booking form, phân công, chương trình chính dời theo; dịch vụ đã đặt về Chưa đặt để xác nhận lại với NCC. Chuyến bay không đổi.", args: [bookingId], fields: [req("newStart", DATE)] },

  // ---- Báo giá & tour mẫu
  create_quote: {
    group: "Báo giá & tour", desc: "Tạo bản mới: requestId → báo giá của request chưa chốt (chỉ từ danh mục, chương trình soạn trong app); bookingId → chương trình của booking (đã chốt). Bản đầu lấy từ request / booking / tour mẫu; bản sau chép từ fromId hoặc bản mới nhất. Trả quoteId; sau đó find_tour_days (ghép ngày từ tour mẫu) → price_sheet → set_quote_services (dịch vụ, tiêu đề, nội dung từng ngày); điều khoản, ảnh thì get_quote_for_edit → save_quote.",
    args: [opt("requestId", "id request (chưa chốt)"), opt("bookingId", "id booking (chương trình sau chốt)"), opt("fromId", "id báo giá để chép"), opt("mode", "cách tính giá khi tạo mới — chỉ booking; request luôn CATALOG", { values: PRICING_MODES })],
  },
  save_quote: {
    group: "Báo giá & tour", desc: "Lưu toàn bộ báo giá nháp. Lấy dữ liệu bằng get_quote_for_edit, sửa rồi gửi lại nguyên đối tượng (giữ updatedAt).",
    args: [arg("quoteId", "id báo giá"), arg("input", "đối tượng như get_quote_for_edit trả về (trường input)", { type: "json" })],
  },
  send_quote: { group: "Báo giá & tour", desc: "Đánh dấu đã gửi khách: khoá bản; bản của request → Đã báo giá, hẹn follow-up; bản của booking → báo điều hành (không tự gửi email).", args: [arg("quoteId", "id báo giá")] },
  decline_quote: { group: "Báo giá & tour", desc: "Đánh dấu khách không chọn báo giá này.", args: [arg("quoteId", "id báo giá")] },
  share_quote: { group: "Báo giá & tour", desc: "Tạo link chương trình công khai cho khách.", args: [arg("quoteId", "id báo giá")] },
  create_tour: { group: "Báo giá & tour", desc: "Tạo tour mẫu trống. Sau đó get_tour_for_edit → save_tour." },
  save_tour: {
    group: "Báo giá & tour", desc: "Lưu toàn bộ tour mẫu. Lấy dữ liệu bằng get_tour_for_edit, sửa rồi gửi lại (giữ updatedAt).",
    args: [arg("tourId", "id tour"), arg("input", "đối tượng như get_tour_for_edit trả về (trường input)", { type: "json" })],
  },
  duplicate_tour: { group: "Báo giá & tour", desc: "Nhân bản tour mẫu.", args: [arg("tourId", "id tour")] },
  save_quote_as_tour: { group: "Báo giá & tour", desc: "Lưu báo giá thành tour mẫu mới.", args: [arg("quoteId", "id báo giá"), arg("name", "tên tour")] },

  // ---- Danh mục & giá
  save_product: {
    group: "Danh mục & giá", desc: "Tạo (bỏ trống productId) hoặc sửa dịch vụ trong danh mục.", args: [opt("productId", "id dịch vụ để sửa")], fields: PRODUCT_FIELDS,
    prefill: (d, a) => (a.productId ? pick(byId(d.products, a.productId), names(PRODUCT_FIELDS)) : undefined),
  },
  save_price: {
    group: "Danh mục & giá", desc: "Thêm (bỏ trống priceId) hoặc sửa 1 dòng giá của dịch vụ.", args: [arg("productId", "id dịch vụ"), opt("priceId", "id dòng giá để sửa")], fields: PRICE_FIELDS,
    prefill: (d, a) => {
      const p = a.priceId ? byId(d.productPrices, a.priceId) : undefined;
      const v = pick(p, names(PRICE_FIELDS).filter((x) => x !== "vatIncluded"));
      return v && p ? { ...v, vatIncluded: p.vatIncluded === true ? "yes" : p.vatIncluded === false ? "no" : "" } : v;
    },
  },
  add_service_option: {
    group: "Danh mục & giá", desc: "Thêm hạng phòng / loại cabin cho khách sạn, tàu — chép từ hạng có sẵn.",
    args: [arg("fromId", "id hạng phòng gốc"), arg("label", "tên hạng phòng mới"), arg("copyPrices", "chép giá", { type: "boolean" })],
  },
  save_content_block: {
    group: "Danh mục & giá", desc: "Thêm / sửa đoạn nội dung chương trình (Included, Excluded…).", args: [opt("blockId", "id đoạn để sửa")], fields: BLOCK_FIELDS,
    prefill: (d, a) => (a.blockId ? pick(byId(d.contentBlocks, a.blockId), names(BLOCK_FIELDS)) : undefined),
  },
  create_city: {
    group: "Danh mục & giá", desc: "Thêm thành phố / điểm đến.",
    fields: [req("code", "chữ, số, _"), req("nameEn"), req("nameVi"), f("region", undefined, { values: REGIONS }), f("aliases", "tên khác, cách nhau dấu phẩy"), f("sort"), f("active", undefined, { flag: true, defaultOn: true })],
  },
  link_supplier_product: {
    group: "Danh mục & giá", desc: "Gắn NCC cung cấp dịch vụ.",
    args: [arg("supplierId", "id NCC"), arg("productId", "id dịch vụ"), opt("preferred", "NCC ưu tiên", { type: "boolean" }), opt("supplierRef", "mã dịch vụ phía NCC")],
  },
  set_preferred_supplier: { group: "Danh mục & giá", desc: "Đặt / bỏ NCC ưu tiên.", args: [arg("linkId", "id liên kết NCC–dịch vụ"), arg("preferred", "true / false", { type: "boolean" })] },
  set_supplier_cost: {
    group: "Danh mục & giá", desc: "Đặt giá Thường của NCC cho dịch vụ trong một năm.",
    args: [arg("supplierId", "id NCC"), arg("productId", "id dịch vụ"), opt("year", "năm, bỏ trống = năm nay", { type: "number" }), arg("cost", "giá", { type: "number" })],
  },

  // ---- NCC, guide & tài xế
  save_supplier: {
    group: "NCC", desc: "Tạo (bỏ trống supplierId) hoặc sửa hồ sơ NCC.", args: [opt("supplierId", "id NCC để sửa")], fields: SUPPLIER_FIELDS,
    prefill: (d, a) => (a.supplierId ? pick(byId(d.suppliers, a.supplierId), names(SUPPLIER_FIELDS)) : undefined),
  },
  quick_create_supplier: {
    group: "NCC", desc: "Tạo nhanh NCC nháp (báo nếu trùng tên, force=true để vẫn tạo).",
    args: [arg("name", "tên"), arg("type", "loại", { values: SUPPLIER_TYPES }), opt("cityId", "id thành phố"), opt("phone", "SĐT"), opt("force", "tạo dù trùng", { type: "boolean" })],
  },
  set_supplier_status: { group: "NCC", desc: "Đổi trạng thái NCC (duyệt, ngưng, chặn).", args: [arg("supplierId", "id NCC"), arg("status", "trạng thái", { values: SUPPLIER_STATUSES })] },
  create_supplier_contact: {
    group: "NCC", desc: "Thêm người liên hệ của NCC.", args: [arg("supplierId", "id NCC")],
    fields: [req("name"), req("role", undefined, { values: CONTACT_ROLES }), f("phone"), f("email"), f("whatsapp"), f("note"), f("isPrimary", undefined, { flag: true })],
  },
  create_supplier_contract: {
    group: "NCC", desc: "Thêm hợp đồng NCC.", args: [arg("supplierId", "id NCC")],
    fields: [f("code"), f("title"), f("fileUrl"), f("cancellationPolicy"), f("childPolicy"), f("note"), req("validFrom", DATE), req("validTo", DATE), f("currency", undefined, { values: ["VND", "USD"], auto: true }), f("active", undefined, { flag: true })],
  },
  link_free_text_supplier: {
    group: "NCC", desc: "Gắn tên NCC gõ tay (trong phiếu điều tour) với NCC trong danh mục.",
    args: [arg("name", "tên NCC gõ tay"), arg("supplierId", "id NCC"), opt("type", "loại", { values: SUPPLIER_TYPES })],
  },
  save_resource: {
    group: "NCC", desc: "Thêm (bỏ trống resourceId) hoặc sửa guide / tài xế.", args: [opt("resourceId", "id để sửa")], fields: RESOURCE_FIELDS,
    prefill: (d, a) => (a.resourceId ? pick(byId(d.resources, a.resourceId), names(RESOURCE_FIELDS)) : undefined),
  },

  // ---- Chat, mẫu tin, khác
  create_lead_from_chat: { group: "Chat & mẫu tin", desc: "Tạo request từ hội thoại Pancake. SĐT, email, nguồn, ngày nhận, tin của khách, Ads ID không gửi thì app tự lấy từ hội thoại (như form); gửi rỗng = bỏ trống.", args: [arg("conversationId", "id hội thoại")], fields: LEAD_FIELDS },
  link_chat: { group: "Chat & mẫu tin", desc: "Gắn hội thoại Pancake vào request.", args: [arg("conversationId", "id hội thoại"), requestId] },
  move_chat: { group: "Chat & mẫu tin", desc: "Chuyển hội thoại sang request khác (mã hoặc link request).", args: [arg("conversationId", "id hội thoại"), arg("requestRef", "mã / link request")] },
  import_chat_to_request: { group: "Chat & mẫu tin", desc: "Gắn hội thoại vào request bằng link / id Pancake.", args: [requestId, arg("input", "link hoặc id hội thoại Pancake")] },
  set_chat_ignored: { group: "Chat & mẫu tin", desc: "Bỏ qua / khôi phục hội thoại ở Pancake Leads.", args: [arg("conversationId", "id hội thoại"), arg("ignored", "true / false", { type: "boolean" }), opt("reason", "lý do bỏ qua: SPAM (rác, khách nhắn thêm cũng không hiện lại) | IDLE (hỏi vu vơ) | NO_SERVICE (ngoài dịch vụ) | DUPLICATE (trùng) | JOB (tuyển dụng)")] },
  sync_chat_history: { group: "Chat & mẫu tin", desc: "Tải lại lịch sử hội thoại từ Pancake.", args: [arg("conversationId", "id hội thoại")] },
  save_template: {
    group: "Chat & mẫu tin", desc: "Thêm / sửa mẫu tin nhắn gửi khách.", args: [opt("templateId", "id mẫu để sửa")], fields: TEMPLATE_FIELDS,
    prefill: (d, a) => (a.templateId ? pick(byId(d.messageTemplates, a.templateId), names(TEMPLATE_FIELDS)) : undefined),
  },
  log_message: {
    group: "Chat & mẫu tin", desc: "Ghi lại đã nhắn khách (ngoài app) vào nhật ký request / booking.",
    args: [opt("requestId", "id request"), opt("bookingId", "id booking"), opt("templateId", "id mẫu tin"), arg("channel", "kênh", { values: ["WHATSAPP", "EMAIL", "COPY"] }), arg("body", "nội dung")],
  },
  mark_all_notifications_read: { group: "Chat & mẫu tin", desc: "Đánh dấu đã đọc mọi thông báo của bạn." },
} satisfies Record<string, ActionSpec>;

export type ActionName = keyof typeof ACTION_SPECS;
export const ACTION_NAMES = Object.keys(ACTION_SPECS) as ActionName[];
export const actionSpec = (name: string): ActionSpec | undefined => (ACTION_SPECS as Record<string, ActionSpec>)[name];

/** Mô tả gọn cho AI (list_actions) */
export function describeAction(name: ActionName) {
  const x: ActionSpec = ACTION_SPECS[name];
  return {
    action: name,
    group: x.group,
    desc: x.desc,
    args: (x.args ?? []).map((a) => ({ name: a.name, hint: a.hint, required: !!a.required, type: a.type ?? "string", ...(a.values ? { values: a.values } : {}) })),
    fields: (x.fields ?? []).map((fl) => ({
      name: fl.name, ...(fl.hint ? { hint: fl.hint } : {}), ...(fl.required ? { required: true } : {}), ...(fl.values ? { values: fl.values } : {}),
      ...(fl.multi ? { multi: true } : {}), ...(fl.flag ? { type: "boolean" } : {}), ...(fl.defaultOn ? { defaultWhenCreating: true } : {}),
    })),
    ...(x.prefill ? { partialUpdate: "Chỉ gửi trường cần đổi; trường khác giữ nguyên" } : {}),
  };
}

/** Kiểm tham số trước khi chạy: thiếu tham số, kiểu, trường lạ */
export function checkArgs(spec: ActionSpec, a: Args, fields: Rec): string | null {
  for (const x of spec.args ?? []) {
    const v = a[x.name];
    if (v === undefined || v === null || v === "") {
      if (x.required) return `Thiếu tham số ${x.name} (${x.hint})`;
      continue;
    }
    if (x.type === "boolean" && typeof v !== "boolean") return `${x.name} phải là true / false`;
    if (x.type === "number" && typeof v !== "number") return `${x.name} phải là số`;
    if (x.type === "json" && typeof v !== "object") return `${x.name} phải là đối tượng JSON`;
    if ((x.type ?? "string") === "string" && typeof v !== "string") return `${x.name} phải là chuỗi`;
    if (x.values && !x.values.includes(s(v))) return `${x.name} phải là một trong: ${x.values.join(", ")}`;
  }
  const known = new Set((spec.args ?? []).map((x) => x.name));
  const extra = Object.keys(a).filter((k) => !known.has(k));
  if (extra.length) return `Tham số không có: ${extra.join(", ")} — trường của form gửi trong fields`;
  const allowed = new Set((spec.fields ?? []).map((x) => x.name));
  const unknown = Object.keys(fields).filter((k) => !allowed.has(k));
  if (unknown.length) return `Trường không có trong form: ${unknown.join(", ")}`;
  return spec.deny?.(a, fields) ?? null;
}

/**
 * Ghép giá trị hiện tại + trường AI gửi → FormData như form giao diện gửi lên: ô trống gửi "" (form thật luôn gửi đủ ô),
 * ô tick chỉ gửi "on" khi bật, ô nhiều giá trị gửi từng giá trị. AI gửi null / "" = xoá trường.
 * Ô `auto` không có giá trị thì không gửi (enum / số không nhận chuỗi rỗng).
 */
export function buildForm(spec: ActionSpec, current: Rec | undefined, fields: Rec): FormData {
  const merged: Rec = { ...(current ?? {}), ...fields };
  const fd = new FormData();
  for (const fl of spec.fields ?? []) {
    const v = merged[fl.name] === undefined && fl.defaultOn && !current ? true : merged[fl.name];
    if (fl.marker && v !== undefined) fd.append(fl.marker, "1");
    if (v === undefined || v === null) {
      if (!fl.flag && !fl.multi && !fl.auto) fd.append(fl.name, "");
      continue;
    }
    if (fl.auto && v === "") continue;
    if (fl.flag) {
      if (v === true || v === "on" || v === "true") fd.append(fl.name, "on");
      continue;
    }
    if (Array.isArray(v)) {
      for (const x of v) fd.append(fl.name, String(x));
      continue;
    }
    fd.append(fl.name, String(v));
  }
  return fd;
}
