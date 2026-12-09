import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BOOKING_STATUSES, REQUEST_STATUSES } from "../domain/types";
import {
  ToolError, followUpsDue, getBooking, getRequest, receivableList, searchBookings, searchRequests, todayTaskList, upcomingDepartures, whoami,
  type ToolCtx,
} from "./tools";
import { TOOL_SCOPE, type AiScope } from "./scopes";
import { addFollowUp, addInternalNote, type Tx } from "./write-tools";

/**
 * MCP server (chỉ đọc) — docs/MCP.md. Tạo mới cho mỗi HTTP request (stateless).
 * `ctx()` nạp người dùng + dữ liệu khi tool được gọi; `log()` ghi nhật ký mỗi lần gọi tool.
 */
export const MCP_SERVER_NAME = "emoasia";

const INSTRUCTIONS = `Dữ liệu nội bộ EmoAsia Travel (công ty du lịch inbound Việt Nam): request (khách hỏi tour / lead) → báo giá → booking (tour đã chốt) → điều hành → thanh toán.
Bạn hành động thay người dùng này: chỉ thấy / làm được những gì vai trò của họ làm được và Quản trị đã cấp cho AI. Tool đọc không thay đổi gì; tool ghi (nếu có) chỉ gọi khi người dùng yêu cầu rõ ràng, nhắc lại nội dung sẽ ghi trước khi gọi. Tiền tính bằng VND trừ khi tên trường ghi USD. Ngày dạng YYYY-MM-DD (giờ Việt Nam).
Trả lời người dùng bằng tiếng Việt, ngắn gọn; kèm link (trường url) khi nhắc đến một request / booking cụ thể. Không có thông tin liên hệ / giấy tờ của khách qua kênh này — người dùng mở app để xem.`;

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày dạng YYYY-MM-DD");
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

export interface McpServerOpts {
  /** Nhóm quyền AI của vai trò người dùng (aiScopesFor) — tool ngoài nhóm không được khai báo */
  scopes: ReadonlySet<AiScope>;
  /** Transaction ghi DB; không có → không khai báo tool ghi */
  tx?: Tx;
  /** Gọi sau khi tool ghi thành công (làm mới cache trang) */
  afterWrite?: () => void;
}

export function createMcpServer(ctx: () => Promise<ToolCtx>, log: (tool: string, args: unknown) => Promise<void> = async () => {}, opts: McpServerOpts) {
  const server = new McpServer({ name: MCP_SERVER_NAME, version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const allowed = (tool: string) => {
    const sc = TOOL_SCOPE[tool];
    return sc === null || (sc !== undefined && opts.scopes.has(sc));
  };
  // Chỉ khai báo tool thuộc nhóm được cấp (AI không thấy tool ngoài quyền)
  const reg = ((name: string, config: unknown, cb: unknown) =>
    allowed(name) ? (server.registerTool.bind(server) as (n: string, c: unknown, f: unknown) => unknown)(name, config, cb) : undefined) as typeof server.registerTool;

  const run = async (tool: string, args: unknown, fn: (c: ToolCtx) => unknown) => {
    try {
      const c = await ctx();
      const out = await fn(c);
      await log(tool, args);
      return { content: [{ type: "text" as const, text: JSON.stringify(out) }] };
    } catch (e) {
      if (e instanceof ToolError) return { isError: true, content: [{ type: "text" as const, text: e.message }] };
      throw e;
    }
  };

  reg(
    "whoami",
    { title: "Tôi là ai", description: "Người dùng đang kết nối, vai trò, phạm vi dữ liệu được xem và ngày hôm nay.", annotations: READ },
    async () => run("whoami", {}, (c) => whoami(c)),
  );

  reg(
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

  reg(
    "get_request",
    {
      title: "Xem request",
      description: "Chi tiết 1 request: yêu cầu của khách, lịch sử follow-up, ghi chú nội bộ, các bản báo giá, tài liệu, booking đã chốt.",
      inputSchema: { idOrCode: z.string().min(1).max(100).describe("id hoặc mã request") },
      annotations: READ,
    },
    async (a) => run("get_request", a, (c) => getRequest(c, a.idOrCode)),
  );

  reg(
    "follow_ups_due",
    { title: "Follow-up cần làm", description: "Request cần follow-up hôm nay hoặc đã quá hẹn (kèm lần follow-up gần nhất) và request đã báo giá nhưng chưa đặt lịch follow-up.", annotations: READ },
    async () => run("follow_ups_due", {}, (c) => followUpsDue(c)),
  );

  reg(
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

  reg(
    "get_booking",
    {
      title: "Xem booking",
      description: "Chi tiết 1 booking: ngày, số khách, người phụ trách, ghi chú điều hành, chuyến bay, dịch vụ và trạng thái đặt với nhà cung cấp, tài chính và lịch thu (nếu được xem).",
      inputSchema: { idOrCode: z.string().min(1).max(100).describe("id hoặc mã booking") },
      annotations: READ,
    },
    async (a) => run("get_booking", a, (c) => getBooking(c, a.idOrCode)),
  );

  reg(
    "upcoming_departures",
    {
      title: "Đoàn sắp khởi hành",
      description: "Booking khởi hành trong N ngày tới (mặc định 14), kèm số dịch vụ chưa xác nhận.",
      inputSchema: { days: z.number().int().min(1).max(90).optional() },
      annotations: READ,
    },
    async (a) => run("upcoming_departures", a, (c) => upcomingDepartures(c, a)),
  );

  reg(
    "today_tasks",
    { title: "Việc hôm nay", description: "Danh sách việc cần làm của người dùng (giống trang Hôm nay của app): follow-up, thu tiền, gửi điều hành, dịch vụ chưa xác nhận…", annotations: READ },
    async () => run("today_tasks", {}, (c) => todayTaskList(c)),
  );

  reg(
    "receivables",
    {
      title: "Công nợ phải thu",
      description: "Tiền khách còn phải trả theo booking (theo lịch thu trong invoice), số quá hạn. Kế toán / quản lý: toàn công ty; sales: booking của mình.",
      inputSchema: { overdueOnly: z.boolean().optional().describe("Chỉ booking có khoản quá hạn"), limit: z.number().int().min(1).max(50).optional() },
      annotations: READ,
    },
    async (a) => run("receivables", a, (c) => receivableList(c, a)),
  );

  if (opts.tx) {
    const tx = opts.tx;
    const write = (tool: string, args: unknown, fn: (c: ToolCtx) => Promise<unknown>) =>
      run(tool, args, async (c) => {
        const out = await fn(c);
        opts.afterWrite?.();
        return out;
      });
    reg(
      "add_follow_up",
      {
        title: "Ghi follow-up",
        description: "Ghi 1 lần follow-up vào request (feedback của khách, hẹn lần sau) — như nút Ghi follow-up trong app. Request đang Mới / Đã liên hệ / Đã báo giá chuyển sang Đang follow-up.",
        inputSchema: {
          requestIdOrCode: z.string().min(1).max(100),
          feedback: z.string().min(2).max(2000).describe("Feedback / nội dung trao đổi với khách"),
          date: DATE.optional().describe("Ngày follow-up, mặc định hôm nay"),
          nextFollowUpAt: DATE.optional().describe("Hẹn follow-up lần sau, mặc định sau 3 ngày"),
        },
        annotations: WRITE,
      },
      async (a) => write("add_follow_up", a, (c) => addFollowUp(c, tx, a)),
    );
    reg(
      "add_internal_note",
      {
        title: "Ghi chú nội bộ",
        description: "Gửi ghi chú nội bộ vào request hoặc booking (chỉ thêm, không sửa / xoá được). Viết @Tên đầy đủ của đồng nghiệp để báo cho họ.",
        inputSchema: {
          requestIdOrCode: z.string().min(1).max(100).optional(),
          bookingIdOrCode: z.string().min(1).max(100).optional(),
          body: z.string().min(1).max(5000),
        },
        annotations: WRITE,
      },
      async (a) => write("add_internal_note", a, (c) => addInternalNote(c, tx, a)),
    );
  }

  return server;
}
