import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BOOKING_STATUSES, REQUEST_STATUSES } from "../domain/types";
import {
  ToolError, followUpsDue, getBooking, getRequest, receivableList, searchBookings, searchRequests, todayTaskList, upcomingDepartures, whoami,
  type ToolCtx,
} from "./tools";

/**
 * MCP server (chỉ đọc) — docs/MCP.md. Tạo mới cho mỗi HTTP request (stateless).
 * `ctx()` nạp người dùng + dữ liệu khi tool được gọi; `log()` ghi nhật ký mỗi lần gọi tool.
 */
export const MCP_SERVER_NAME = "emoasia";

const INSTRUCTIONS = `Dữ liệu nội bộ EmoAsia Travel (công ty du lịch inbound Việt Nam): request (khách hỏi tour / lead) → báo giá → booking (tour đã chốt) → điều hành → thanh toán.
Mọi tool chỉ đọc và chỉ trả dữ liệu người dùng này được xem theo vai trò của họ. Tiền tính bằng VND trừ khi tên trường ghi USD. Ngày dạng YYYY-MM-DD (giờ Việt Nam).
Trả lời người dùng bằng tiếng Việt, ngắn gọn; kèm link (trường url) khi nhắc đến một request / booking cụ thể. Không có thông tin liên hệ / giấy tờ của khách qua kênh này — người dùng mở app để xem.`;

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày dạng YYYY-MM-DD");
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

export function createMcpServer(ctx: () => Promise<ToolCtx>, log: (tool: string, args: unknown) => Promise<void> = async () => {}) {
  const server = new McpServer({ name: MCP_SERVER_NAME, version: "1.0.0" }, { instructions: INSTRUCTIONS });

  const run = async (tool: string, args: unknown, fn: (c: ToolCtx) => unknown) => {
    try {
      const c = await ctx();
      const out = fn(c);
      await log(tool, args);
      return { content: [{ type: "text" as const, text: JSON.stringify(out) }] };
    } catch (e) {
      if (e instanceof ToolError) return { isError: true, content: [{ type: "text" as const, text: e.message }] };
      throw e;
    }
  };

  server.registerTool(
    "whoami",
    { title: "Tôi là ai", description: "Người dùng đang kết nối, vai trò, phạm vi dữ liệu được xem và ngày hôm nay.", annotations: READ },
    async () => run("whoami", {}, (c) => whoami(c)),
  );

  server.registerTool(
    "search_requests",
    {
      title: "Tìm request",
      description: "Tìm request (khách hỏi tour) theo tên khách, mã, email, số điện thoại, quốc tịch; lọc trạng thái và ngày nhận. Sales chỉ thấy request mình phụ trách.",
      inputSchema: {
        query: z.string().max(200).optional().describe("Từ khoá; không dấu cũng được"),
        status: z.array(z.enum(REQUEST_STATUSES)).optional().describe("NEW mới · CONTACTED đã liên hệ · QUOTED đã báo giá · FOLLOW_UP đang follow-up · WON chốt · LOST mất"),
        receivedFrom: DATE.optional().describe("Nhận từ ngày"),
        receivedTo: DATE.optional().describe("Nhận đến ngày"),
        limit: z.number().int().min(1).max(50).optional().describe("Số kết quả, mặc định 20"),
      },
      annotations: READ,
    },
    async (a) => run("search_requests", a, (c) => searchRequests(c, a)),
  );

  server.registerTool(
    "get_request",
    {
      title: "Xem request",
      description: "Chi tiết 1 request: yêu cầu của khách, lịch sử follow-up, ghi chú nội bộ, các bản báo giá, tài liệu, booking đã chốt.",
      inputSchema: { idOrCode: z.string().min(1).max(100).describe("id hoặc mã request") },
      annotations: READ,
    },
    async (a) => run("get_request", a, (c) => getRequest(c, a.idOrCode)),
  );

  server.registerTool(
    "follow_ups_due",
    { title: "Follow-up cần làm", description: "Request cần follow-up hôm nay hoặc đã quá hẹn (kèm lần follow-up gần nhất) và request đã báo giá nhưng chưa đặt lịch follow-up.", annotations: READ },
    async () => run("follow_ups_due", {}, (c) => followUpsDue(c)),
  );

  server.registerTool(
    "search_bookings",
    {
      title: "Tìm booking",
      description: "Tìm booking (tour đã chốt) theo tên khách, mã, quốc tịch; lọc trạng thái và ngày khởi hành. Có giá / đã thu / còn phải thu nếu người dùng được xem tài chính booking đó.",
      inputSchema: {
        query: z.string().max(200).optional(),
        status: z.array(z.enum(BOOKING_STATUSES)).optional().describe("PENDING chờ · RECEIVED đã nhận · DONE xong · CANCELLED huỷ"),
        startFrom: DATE.optional().describe("Khởi hành từ ngày"),
        startTo: DATE.optional().describe("Khởi hành đến ngày"),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: READ,
    },
    async (a) => run("search_bookings", a, (c) => searchBookings(c, a)),
  );

  server.registerTool(
    "get_booking",
    {
      title: "Xem booking",
      description: "Chi tiết 1 booking: ngày, số khách, người phụ trách, ghi chú điều hành, chuyến bay, dịch vụ và trạng thái đặt với nhà cung cấp, tài chính và lịch thu (nếu được xem).",
      inputSchema: { idOrCode: z.string().min(1).max(100).describe("id hoặc mã booking") },
      annotations: READ,
    },
    async (a) => run("get_booking", a, (c) => getBooking(c, a.idOrCode)),
  );

  server.registerTool(
    "upcoming_departures",
    {
      title: "Đoàn sắp khởi hành",
      description: "Booking khởi hành trong N ngày tới (mặc định 14), kèm số dịch vụ chưa xác nhận.",
      inputSchema: { days: z.number().int().min(1).max(90).optional() },
      annotations: READ,
    },
    async (a) => run("upcoming_departures", a, (c) => upcomingDepartures(c, a)),
  );

  server.registerTool(
    "today_tasks",
    { title: "Việc hôm nay", description: "Danh sách việc cần làm của người dùng (giống trang Hôm nay của app): follow-up, thu tiền, gửi điều hành, dịch vụ chưa xác nhận…", annotations: READ },
    async () => run("today_tasks", {}, (c) => todayTaskList(c)),
  );

  server.registerTool(
    "receivables",
    {
      title: "Công nợ phải thu",
      description: "Tiền khách còn phải trả theo booking (theo lịch thu trong invoice), số quá hạn. Kế toán / quản lý: toàn công ty; sales: booking của mình.",
      inputSchema: { overdueOnly: z.boolean().optional().describe("Chỉ booking có khoản quá hạn"), limit: z.number().int().min(1).max(50).optional() },
      annotations: READ,
    },
    async (a) => run("receivables", a, (c) => receivableList(c, a)),
  );

  return server;
}
