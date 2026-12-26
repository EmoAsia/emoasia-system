import { beforeAll, describe, expect, it, vi } from "vitest";

/** Luồng request: mở lại, hẹn nhắc, follow-up nhanh / hàng loạt, hoàn tác, sửa chống đè, chốt không giá (12/2026) — PGlite */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, impersonation: async () => undefined, actingUserId: () => undefined }));
import { logMessage } from "@/app/actions/messages";
import { followUpQueue } from "@/app/actions/quick";
import { closeRequests, markFollowedUp, rescheduleFollowUp, setRequestPriority, undoRequestWork } from "@/app/actions/request-work";
import { addFollowUp, assignRequestSales, changeRequestCustomer, convertToBooking, createRequest, deleteFollowUp, linkRequestBooking, setRequestStatus, updateRequest } from "@/app/actions/requests";
import { confirmProgram } from "@/app/actions/program";
import { db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";

vi.setConfig({ testTimeout: 30_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const today = todayISO();
let admin: User, sales: User, other: User, marketing: User;
const mk = async (v: Record<string, unknown> = {}) => insertRow((await sql()).query, "request", { customerName: "Ms. Work", receivedAt: addDays(today, -5), status: "QUOTED", quoteSentAt: addDays(today, -3), legacySource: "2026", salesId: sales.id, ...v });
interface Row { status: string; next: string | null; quoted: string | null; code: string | null; reason: string | null; lost: string | null }
const at = async (id: string) => (await q<Row>("SELECT status, next_follow_up_at::text AS next, quote_sent_at::text AS quoted, lost_code AS code, lost_reason AS reason, lost_at::text AS lost FROM app.request WHERE id = $1", [id]))[0];
const count = async (id: string) => (await q("SELECT 1 FROM app.follow_up WHERE request_id = $1", [id])).length;

beforeAll(async () => {
  const d = await db();
  const team = d.users.filter((u) => u.role === "SALES" && u.active && (u.teams ?? []).includes("SALES"));
  admin = d.users.find((u) => u.role === "ADMIN")!;
  [sales, other] = team;
  marketing = d.users.find((u) => u.role === "MARKETING")!;
}, 120_000);

describe("đóng và mở lại", () => {
  it("Không chốt cần nhóm lý do; mở lại thì hẹn hôm nay, lý do cũ còn trong nhật ký", async () => {
    S.user = sales;
    const id = await mk({ nextFollowUpAt: addDays(today, 9) });
    expect((await setRequestStatus(id, {}, fd({ status: "LOST" }))).fieldErrors).toHaveProperty("lostCode");
    expect((await setRequestStatus(id, {}, fd({ status: "LOST", lostCode: "OTHER" }))).fieldErrors).toHaveProperty("lostReason");
    expect((await setRequestStatus(id, {}, fd({ status: "LOST", lostCode: "PRICE", lostReason: "vượt ngân sách" }))).ok).toBe(true);
    expect(await at(id)).toMatchObject({ status: "LOST", next: null, code: "PRICE", reason: "vượt ngân sách", lost: today });
    expect((await setRequestStatus(id, {}, fd({ status: "FOLLOW_UP" }))).ok).toBe(true);
    expect(await at(id)).toMatchObject({ status: "FOLLOW_UP", next: today, code: null, reason: null, lost: null });
    const logs = await q<{ d: { before: { lostReason: string } } }>("SELECT detail AS d FROM app.audit_log WHERE entity_id = $1 AND action = 'status' ORDER BY created_at", [id]);
    expect(logs[1].d.before.lostReason).toBe("vượt ngân sách");
  });
  it("hộp Trạng thái chỉ đổi ngày → ghi là dời hẹn; giữ ngày quá hạn thì được, chọn ngày đã qua thì chặn", async () => {
    S.user = sales;
    const id = await mk({ nextFollowUpAt: addDays(today, -2) });
    expect((await setRequestStatus(id, {}, fd({ status: "QUOTED", nextFollowUpAt: addDays(today, -1) }))).fieldErrors).toHaveProperty("nextFollowUpAt");
    expect((await setRequestStatus(id, {}, fd({ status: "FOLLOW_UP", nextFollowUpAt: addDays(today, -2) }))).ok).toBe(true);
    expect((await setRequestStatus(id, {}, fd({ status: "FOLLOW_UP", nextFollowUpAt: addDays(today, 4) }))).ok).toBe(true);
    expect(await at(id)).toMatchObject({ status: "FOLLOW_UP", next: addDays(today, 4) });
    expect((await q<{ action: string }>("SELECT action FROM app.audit_log WHERE entity_id = $1 ORDER BY created_at", [id])).map((x) => x.action)).toEqual(["status", "reschedule"]);
  });
  it("khách bấm xác nhận trên link: request đã đóng mở lại, còn mở thì kéo hẹn về hôm nay", async () => {
    const lost = await mk({ status: "LOST", lostCode: "NO_REPLY", lostAt: today }), open = await mk({ nextFollowUpAt: addDays(today, 6) });
    for (const [i, id] of [lost, open].entries()) {
      const token = `${"ab"[i]}`.repeat(24);
      await insertRow((await sql()).query, "quote", { requestId: id, revision: 1, status: "SENT", sentAt: new Date(), shareToken: token, title: "Tour", adults: 2, children: 0, startDate: addDays(today, 60), pricePerPax: 5_000_000, pricePerPaxUsd: 200, usdRate: 25_000 });
      expect(await confirmProgram({ token, name: "Vera" })).toEqual({ ok: true });
    }
    expect(await at(lost)).toMatchObject({ status: "FOLLOW_UP", next: today, code: null, lost: null });
    expect(await at(open)).toMatchObject({ status: "QUOTED", next: today });
  });
});

describe("không rơi khỏi danh sách nhắc việc", () => {
  it("gửi tin đầu tiên / đổi tay sang Đã liên hệ → tự hẹn hôm sau", async () => {
    S.user = sales;
    const a = await mk({ status: "NEW", quoteSentAt: undefined }), b = await mk({ status: "NEW", quoteSentAt: undefined });
    await logMessage({ requestId: a, channel: "COPY", body: "Hello" });
    await setRequestStatus(b, {}, fd({ status: "CONTACTED" }));
    for (const id of [a, b]) expect(await at(id)).toMatchObject({ status: "CONTACTED", next: addDays(today, 1) });
  });
  it("hàng đợi follow-up của sales gồm request đang làm mà chưa hẹn, không lẫn của người khác", async () => {
    const mine = await mk({ status: "CONTACTED", quoteSentAt: undefined }), theirs = await mk({ salesId: other.id, nextFollowUpAt: today });
    S.user = sales;
    const ids = (await followUpQueue()).items.map((x) => x.id);
    expect(ids).toContain(mine);
    expect(ids).not.toContain(theirs);
  });
});

describe("ghi follow-up", () => {
  it("chưa báo giá → Đã liên hệ (không nhảy qua bước báo giá); đã báo giá → Đang follow up; phản hồi không bắt buộc", async () => {
    S.user = sales;
    const a = await mk({ status: "NEW", quoteSentAt: undefined }), b = await mk();
    for (const id of [a, b]) expect((await addFollowUp(id, {}, fd({ date: today }))).ok).toBe(true);
    expect((await at(a)).status).toBe("CONTACTED");
    expect((await at(b)).status).toBe("FOLLOW_UP");
  });
  it("đóng ngay từ form: đúng nhóm lý do; hẹn vào quá khứ thì báo lỗi", async () => {
    S.user = sales;
    const id = await mk();
    expect((await addFollowUp(id, {}, fd({ date: today, nextFollowUpAt: addDays(today, -1) }))).fieldErrors).toHaveProperty("nextFollowUpAt");
    expect((await addFollowUp(id, {}, fd({ date: today, outcome: "LOST" }))).fieldErrors).toHaveProperty("lostCode");
    expect(await count(id)).toBe(0);
    expect((await addFollowUp(id, {}, fd({ date: today, outcome: "LOST", lostCode: "NO_REPLY" }))).ok).toBe(true);
    expect(await at(id)).toMatchObject({ status: "LOST", code: "NO_REPLY", next: null });
  });
  it("xoá lần ghi nhầm → trạng thái và lịch hẹn về như trước", async () => {
    S.user = sales;
    const id = await mk({ nextFollowUpAt: addDays(today, 2) });
    const before = await at(id);
    await addFollowUp(id, {}, fd({ date: today, feedback: "ghi nhầm khách", nextFollowUpAt: addDays(today, 14) }));
    const [f] = await q<{ id: string }>("SELECT id FROM app.follow_up WHERE request_id = $1", [id]);
    expect((await deleteFollowUp(f.id)).ok).toBe(true);
    expect(await at(id)).toEqual(before);
    expect(await count(id)).toBe(0);
  });
});

describe("thao tác nhanh / hàng loạt", () => {
  it("một lần bấm ghi cả loạt, mỗi khách hẹn theo ngày đến; hoàn tác trả lại đúng cả lô", async () => {
    S.user = sales;
    const near = await mk({ travelStart: addDays(today, 30) }), far = await mk({ travelStart: addDays(today, 200) }), fresh = await mk({ status: "NEW", quoteSentAt: undefined });
    const ids = [near, far, fresh], before = await Promise.all(ids.map(at));
    const r = await markFollowedUp(ids);
    expect(r).toMatchObject({ ok: true, n: 3, skipped: 0 });
    expect((await Promise.all(ids.map(at))).map((x) => [x.status, x.next])).toEqual([["FOLLOW_UP", addDays(today, 3)], ["FOLLOW_UP", addDays(today, 10)], ["CONTACTED", addDays(today, 1)]]);
    expect((await undoRequestWork(r.batch!)).ok).toBe(true);
    expect(await Promise.all(ids.map(at))).toEqual(before);
    expect(await count(near)).toBe(0);
    expect((await undoRequestWork(r.batch!)).error).toBeTruthy();
  });
  it("bỏ qua request của người khác / đã đóng, báo số bỏ qua", async () => {
    S.user = sales;
    const mine = await mk(), theirs = await mk({ salesId: other.id }), closed = await mk({ status: "LOST" });
    expect(await markFollowedUp([mine, theirs, closed], { next: addDays(today, 7) })).toMatchObject({ ok: true, n: 1, skipped: 2, next: addDays(today, 7) });
    expect(await count(theirs)).toBe(0);
    expect((await markFollowedUp([theirs])).error).toBeTruthy();
  });
  it("dời hẹn không thành một lần follow-up; ngày đã qua thì chặn", async () => {
    S.user = sales;
    const id = await mk({ nextFollowUpAt: addDays(today, -4) });
    expect((await rescheduleFollowUp([id], addDays(today, -1))).error).toBeTruthy();
    expect((await rescheduleFollowUp([id], addDays(today, 6))).ok).toBe(true);
    expect(await at(id)).toMatchObject({ status: "QUOTED", next: addDays(today, 6) });
    expect(await count(id)).toBe(0);
  });
  it("đóng cả loạt rồi hoàn tác: chỉ trả lại request chưa ai đổi tiếp", async () => {
    S.user = sales;
    const [a, b] = [await mk({ nextFollowUpAt: today }), await mk()];
    const r = await closeRequests([a, b], { lostCode: "NO_REPLY" });
    expect(r).toMatchObject({ ok: true, n: 2 });
    await setRequestStatus(b, {}, fd({ status: "FOLLOW_UP" }));
    expect((await undoRequestWork(r.batch!)).error).toMatch(/1 \/ 2/);
    expect(await at(a)).toMatchObject({ status: "QUOTED", next: today, code: null });
    expect((await at(b)).status).toBe("FOLLOW_UP");
  });
  it("hoàn tác kéo thẻ Board: request mới không còn ngày gửi báo giá / lịch hẹn", async () => {
    S.user = sales;
    const id = await mk({ status: "NEW", quoteSentAt: undefined }), before = await at(id);
    const r = await setRequestStatus(id, {}, fd({ status: "QUOTED" }));
    expect(await at(id)).toMatchObject({ quoted: today, next: addDays(today, 3) });
    // Người khác không hoàn tác hộ được
    S.user = admin;
    expect((await undoRequestWork(r.batch!)).error).toBeTruthy();
    S.user = sales;
    expect((await undoRequestWork(r.batch!)).ok).toBe(true);
    expect(await at(id)).toEqual(before);
  });
  it("sao ưu tiên: chỉ người sửa được request", async () => {
    const id = await mk();
    S.user = other;
    expect((await setRequestPriority(id, true)).error).toBeTruthy();
    S.user = sales;
    expect((await setRequestPriority(id, true)).ok).toBe(true);
    expect((await db()).requests.find((r) => r.id === id)?.priority).toBe(true);
  });
});

describe("sửa request", () => {
  const opened = (r: Record<string, string>) => ({ customerName: "Ms. Work", salesId: "", receivedAt: addDays(today, -5), phone: "", pax: "", ...r });
  it("hai người sửa cùng lúc: chỉ ghi ô mình đổi, không gỡ sales vừa được chia", async () => {
    const id = await mk({ salesId: undefined, status: "NEW", quoteSentAt: undefined });
    const was = opened({});
    S.user = admin;
    await assignRequestSales(id, sales.id);
    expect((await updateRequest(id, {}, fd({ ...was, customerNotes: "ăn chay", was: JSON.stringify(was) }))).ok).toBe(true);
    const r = (await db()).requests.find((x) => x.id === id)!;
    expect(r).toMatchObject({ salesId: sales.id, customerNotes: "ăn chay" });
    // Dữ liệu cũ sai định dạng (email nhập từ sheet) không làm mất lớp chống đè
    const bad = { ...was, email: "không có" };
    expect((await updateRequest(id, {}, fd({ ...bad, email: "a@b.co", was: JSON.stringify(bad) }))).ok).toBe(true);
    expect((await db()).requests.find((x) => x.id === id)).toMatchObject({ salesId: sales.id, customerNotes: "ăn chay", email: "a@b.co" });
    // Chọn sales khác trên form cũ → báo tải lại
    expect((await updateRequest(id, {}, fd({ ...was, salesId: other.id, was: JSON.stringify(was) }))).fieldErrors).toHaveProperty("salesId");
  });
  it("số khách dạng khoảng; nhật ký ghi từng ô cũ → mới", async () => {
    const id = await mk({ pax: 2 });
    S.user = sales;
    expect((await updateRequest(id, {}, fd({ customerName: "Ms. Work", pax: "vài" }))).fieldErrors).toHaveProperty("pax");
    const was = opened({ salesId: sales.id, pax: "2" });
    await updateRequest(id, {}, fd({ ...was, pax: "4-6", was: JSON.stringify(was) }));
    expect((await db()).requests.find((x) => x.id === id)).toMatchObject({ pax: 4, paxMax: 6 });
    const [log] = await q<{ d: object }>("SELECT detail AS d FROM app.audit_log WHERE entity_id = $1 AND action = 'update'", [id]);
    expect(log.d).toMatchObject({ pax: [2, 4], paxMax: [null, 6] });
    expect(log.d).not.toHaveProperty("customerName");
  });
  it("chuyển sales → cả người nhận và người cũ được báo; người cũ không có link vào request không còn xem được", async () => {
    const id = await mk({ customerName: "Mr. Chuyển Tay" });
    S.user = admin;
    await assignRequestSales(id, other.id);
    const got = await q<{ user_id: string; request_id: string | null; text: string }>("SELECT user_id, request_id, text FROM app.notification WHERE text LIKE '%Mr. Chuyển Tay%' ORDER BY request_id NULLS LAST");
    expect(got.map((n) => [n.user_id, n.request_id])).toEqual([[other.id, id], [sales.id, null]]);
    expect(got[1].text).toContain(other.name);
  });
});

describe("request đã có booking", () => {
  it("nối booking: request chưa chia sales tính cho sales của booking; người ngoài booking không đổi khách được", async () => {
    const id = await mk({ salesId: undefined, status: "CONTACTED", customerName: "Ms. Nối" });
    const booking = await insertRow((await sql()).query, "booking", { code: "WORK-LINK", salesId: sales.id, customerName: "Ms. Nối", adults: 2, children: 0, closedAt: today, startDate: addDays(today, 30), endDate: addDays(today, 33), landTourVN: 1, landTourIntl: 0, airfare: 0, status: "ACTIVE", opsStatus: "NOT_SENT" });
    S.user = admin;
    expect((await linkRequestBooking(id, booking)).ok).toBe(true);
    expect((await db()).requests.find((x) => x.id === id)).toMatchObject({ salesId: sales.id, status: "WON" });
    // Booking bàn giao cho sales khác: người giữ request cũ không ghi đè khách của booking
    await q("UPDATE app.booking SET sales_id = $2 WHERE id = $1", [booking, other.id]);
    S.user = sales;
    const to = await insertRow((await sql()).query, "customer", { name: "Ms. Khách Khác" });
    await mk({ customerId: to });
    expect((await changeRequestCustomer(id, {}, fd({ customerId: to }))).error).toMatch(/booking/);
    expect((await q("SELECT customer_name FROM app.booking WHERE id = $1", [booking]))[0]).toEqual({ customer_name: "Ms. Nối" });
  });
});

describe("chốt", () => {
  it("không có giá bán → không tạo booking", async () => {
    S.user = sales;
    const id = await mk({ code: "WORK-PRICE" });
    const f = { code: "WORK-PRICE", customerName: "Ms. Work", startDate: "2027-05-01", endDate: "2027-05-03", closedAt: today, adults: 2, children: 0, landTourVN: "", landTourIntl: "", airfare: "" };
    expect(await convertToBooking(id, {}, fd(f))).toEqual({ fieldErrors: { landTourVN: "Nhập giá bán" } });
    expect(await q("SELECT 1 FROM app.booking WHERE request_id = $1", [id])).toHaveLength(0);
  });
});

describe("tạo request", () => {
  it("marketing tạo được với khoảng số khách, không ghi được follow-up sau khi sales đã liên hệ", async () => {
    S.user = marketing;
    await createRequest({}, fd({ customerName: "Ms. Khoảng Khách", pax: "4 – 6" })).catch((e) => { if (!String(e?.digest).startsWith("NEXT_REDIRECT")) throw e; });
    const r = (await db()).requests.find((x) => x.customerName === "Ms. Khoảng Khách")!;
    expect(r).toMatchObject({ pax: 4, paxMax: 6 });
    const id = await mk({ status: "CONTACTED" });
    expect((await markFollowedUp([id])).error).toBeTruthy();
  });
});
