import { z } from "zod/v4";
import { PRODUCT_CATEGORIES } from "../domain/catalog";

/**
 * Tham số chọn dịch vụ báo giá, dùng chung cho tool MCP `set_quote_services` và nút AI tính giá (src/lib/ai/quote-services.ts):
 * hai đường AI đọc cùng một lời hướng dẫn từng ô, sửa một chỗ.
 */
const dayNo = z.number().int().min(1).max(60);

export const ADD_SERVICES = z.array(z.object({
  ref: z.string().min(8).max(100).describe("Mã dịch vụ"),
  days: z.array(dayNo).max(60).optional().describe("Các ngày dùng; khách sạn = các đêm; xe, tour, tàu nhiều ngày = chỉ ngày khởi hành. Bỏ trống chỉ với khoản cả tour (nước, tips, bảo hiểm, visa, phụ thu)"),
  seats: z.number().int().min(1).max(60).optional().describe("Số chỗ xe, chỉ khi người dùng yêu cầu khác loại app tự chọn"),
  quantity: z.number().min(0).max(10_000).optional().describe("Số lượng, chỉ khi khác số app tự tính (bữa ăn: tổng số suất trong ngày); dịch vụ đã có trong báo giá thì đổi số lượng dòng đó"),
})).max(200);

export const REMOVE_SERVICES = z.array(z.object({ ref: z.string().min(8).max(100), days: z.array(dayNo).max(60).optional() })).max(200)
  .describe("Bỏ dịch vụ; bỏ trống days = bỏ mọi ngày");

export const CUSTOM_SERVICES = z.array(z.object({
  name: z.string().trim().min(2).max(200),
  category: z.enum(PRODUCT_CATEGORIES).describe("Nhóm: TRANSPORT xe · JOIN_TOUR tour ghép · HOTEL · CRUISE · GUIDE · MEAL · TICKET vé · FLIGHT vé máy bay · SURCHARGE khác"),
  days: z.array(dayNo).max(60).optional(),
  unitCost: z.number().min(0).max(1e10).optional().describe("Giá vốn VND 1 đơn vị, chỉ khi người dùng cho biết hoặc hợp đồng (terms / notes) ghi rõ; bỏ trống = để sales nhập"),
  quantity: z.number().min(0).max(10_000).optional().describe("Bỏ trống = app tự tính (vé, bữa ăn, tour ghép: theo số khách; nhóm khác: 1). Là số lượng cho MỖI ngày trong days; ghi khi giá theo khách mà nhóm là xe"),
  remove: z.boolean().optional().describe("Bỏ dòng tự nhập cùng tên"),
})).max(50)
  .describe("Dịch vụ chương trình có mà danh mục không có (đã xem cả sheet lẫn more của price_sheet): ghi thành dòng tự nhập để không bị quên. Gửi lại cùng tên = sửa dòng đó");

export const ROOMS_QUERY = z.string().min(2).max(100).describe("Tên khách sạn / tàu (+ hạng phòng, thành phố nếu có), mỗi lần 1 nơi, vd. bonne nuit deluxe; hoặc chỉ số sao + thành phố, vd. 3 sao da nang; hoặc loại phòng + thành phố, vd. family hanoi; tàu ngủ đêm: tàu 2n1đ ha long. Kèm terms = điều khoản hợp đồng (phụ thu cuối tuần / lễ, giường phụ, trẻ em): khoản nào áp dụng mà chưa nằm trong giá phòng thì thêm bằng custom");

/** Tool MCP `price_sheet` */
export const PRICE_SHEET_INPUT = {
  quoteId: z.string().min(1).max(100),
  cityCodes: z.array(z.string().max(50)).max(20).optional().describe("Thêm nơi ngoài nơi nghỉ của chương trình (mã thành phố)"),
  rooms: ROOMS_QUERY.optional(),
};

/** Tool MCP `set_quote_services` */
export const SET_SERVICES_INPUT = {
  quoteId: z.string().min(1).max(100),
  days: z.array(z.object({
    dayNo,
    fromTour: z.string().max(20).optional().describe("Mã ngày tour mẫu ở find_tour_days: chép tiêu đề, nội dung, bữa, nơi nghỉ, ảnh vào ngày này; ô ghi kèm thì thay ô đó"),
    title: z.string().max(300).optional(),
    content: z.string().max(8000).optional().describe("Nội dung ngày khách đọc (tiếng Anh), thay cả đoạn đang có; bỏ trống = giữ nguyên"),
    meals: z.string().max(100).optional().describe("Bữa trong ngày, vd. B/L/D"),
    cityCode: z.string().max(50).optional().describe("Nơi nghỉ đêm (mã thành phố); trống = không nghỉ đêm"),
    visitCodes: z.array(z.string().max(50)).max(10).optional().describe("Nơi đi trong ngày mà không nghỉ đêm"),
  })).max(60).optional(),
  title: z.string().max(300).optional().describe("Tên chương trình khách đọc"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Ngày đến, khi báo giá chưa có hoặc khách đổi ngày: giá tính lại theo ngày mới"),
  numDays: z.coerce.number().int().min(1).max(60).optional().describe("Số ngày của chương trình, khi báo giá mới chỉ có 1 ngày hoặc khách đổi số ngày"),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Hạn báo giá, chỉ khi người dùng cho biết"),
  intro: z.string().max(4000).optional().describe("Lời mở đầu khách đọc"),
  add: ADD_SERVICES.optional(),
  remove: REMOVE_SERVICES.optional(),
  custom: CUSTOM_SERVICES.optional(),
  guests: z.object({ adults: z.number().int().min(1).max(500), children: z.number().int().min(0).max(500).optional(), infants: z.number().int().min(0).max(100).optional() }).optional()
    .describe("Số khách, gửi khi khác số đang ghi (báo giá mới coi mọi khách là người lớn). children trả % giá người lớn, infants không tính tiền; mốc tuổi xem guests.note trong kết quả"),
  skipCars: z.array(z.string().max(20)).max(10).optional().describe("Chuyến xe nội thị (mã trong notes) người dùng xác nhận không cần"),
};
