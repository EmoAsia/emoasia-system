import { beforeAll, describe, expect, it, vi } from "vitest";

/** Chứng từ invoice: lưu chống đè, phiên bản đã gửi, xoá / huỷ, đồng bộ theo booking — server action thật trên PGlite */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "app.test"]]), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, actingUserId: () => undefined }));
import * as IV from "@/app/actions/invoice";
import { logMessage } from "@/app/actions/messages";
import { invoiceEditorData } from "@/lib/data/invoice-editor";
import { computeView, db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { bookingMoneyVars } from "@/lib/data/trip-message";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { CustomerInvoice } from "@/lib/domain/invoice";
import { messageVars, renderTemplate } from "@/lib/domain/message";
import type { User } from "@/lib/domain/types";
import { noInvoiceFee } from "./no-fee";

vi.setConfig({ testTimeout: 60_000 });
const D = todayISO();
const q = async (t: string, p?: unknown[]) => (await sql()).query(t, p);
let sales: User, n = 0;
const booking = async (o: Record<string, unknown> = {}) => insertRow((await sql()).query, "booking", {
  code: `IV-${++n}-TEST`, customerName: "Ms. Test Guest", salesId: sales.id, adults: 2, closedAt: "2026-12-01", startDate: addDays(D, 60), endDate: addDays(D, 64),
  opsStatus: "NOT_SENT", landTourVN: 1000, currency: "USD", fxRate: 25_500, ...o,
});
const get = async (id: string) => (await db()).customerInvoices.find((x) => x.id === id)!;
const make = async (o?: Record<string, unknown>) => { const b = await booking(o); return { b, id: (await IV.createInvoice(b)).id! }; };
const payload = (x: CustomerInvoice, o: Partial<CustomerInvoice> = {}) => {
  const { issuedDate, currency, fxRate, lines, depositLandPct, depositOtherPct, adjustments, installments } = { ...x, ...o };
  return structuredClone({ issuedDate, currency, fxRate, lines, depositLandPct, depositOtherPct, adjustments, installments, notes: o.notes ?? x.notes });
};
const pay = async (b: string, invoiceId: string, usd: number, o: Record<string, unknown> = {}) => insertRow((await sql()).query, "fin_txn", {
  kind: "CUSTOMER_IN", date: D, bookingId: b, invoiceId, amount: usd * 25_500, currency: "USD", originalAmount: usd, fxRate: 25_500, payKind: "DEPOSIT", ...o,
});

beforeAll(async () => {
  await db();
  await noInvoiceFee();
  const id = await insertRow((await sql()).query, "app_user", { email: "iv@x", name: "IV", role: "SALES", teams: ["SALES"] });
  sales = (await db()).users.find((u) => u.id === id)!;
  S.user = sales;
}, 120_000);

describe("lưu invoice", () => {
  it("hai người cùng sửa: người lưu sau phải tải lại, không xoá phần người trước; lưu tiếp bằng mốc mới", async () => {
    const { id } = await make();
    const a = await get(id);
    const first = await IV.saveInvoice(id, payload(a, { notes: "Kế toán ghi" }), a.updatedAt);
    expect(first.updatedAt).toBeTruthy();
    expect((await IV.saveInvoice(id, payload(a, { depositLandPct: 50 }), a.updatedAt)).error).toMatch(/người khác sửa/);
    expect(await get(id)).toMatchObject({ notes: "Kế toán ghi", depositLandPct: a.depositLandPct, updatedAt: first.updatedAt });
    expect((await IV.saveInvoice(id, payload(await get(id), { depositLandPct: 50 }), first.updatedAt)).error).toBeUndefined();
    expect(await get(id)).toMatchObject({ notes: "Kế toán ghi", depositLandPct: 50 });
  });
  it("invoice đã huỷ: không sửa được", async () => {
    const { id } = await make();
    await IV.voidInvoice(id, true);
    const a = await get(id);
    expect((await IV.saveInvoice(id, payload(a), a.updatedAt)).error).toMatch(/đã huỷ/);
  });
});

describe("bản đã gửi khách", () => {
  it("gửi lại y hệt không thêm phiên bản; sửa xong báo đã sửa sau v1, gửi lại thành v2; khách trả tiền không tính là sửa", async () => {
    const { b, id } = await make();
    expect(await IV.markInvoiceSent(id, "INVOICE")).toEqual({ n: 1, added: true });
    expect(await IV.markInvoiceSent(id, "INVOICE")).toEqual({ n: 1, added: false });
    const badge = async () => (await invoiceEditorData(sales, (await db()).bookings.find((x) => x.id === b)!, id))!.badge.text;
    expect(await badge()).toBe("Đã gửi invoice v1");
    await pay(b, id, 300);
    expect(await badge()).toBe("Đã gửi invoice v1");
    const a = await get(id);
    await IV.saveInvoice(id, payload(a, { adjustments: [{ label: "Offered bank fee", amount: -12.5 }] }), a.updatedAt);
    expect(await badge()).toBe("Đã sửa sau v1");
    expect((await get(id)).versions[0].data.calc.total).toBe(1000);
    expect(await IV.markInvoiceSent(id, "INVOICE")).toEqual({ n: 2, added: true });
    expect(await badge()).toBe("Đã gửi invoice v2");
    expect(await IV.markInvoiceSent(id, "RECEIPT")).toEqual({ n: 3, added: true });
    expect(await get(id)).toMatchObject({ docMode: "RECEIPT", status: "SENT" });
  });
  it("tin có link invoice từ màn khác cũng tính là đã gửi", async () => {
    const { b, id } = await make();
    const inv = await get(id);
    expect(inv).toMatchObject({ status: "DRAFT", token: expect.stringMatching(/^[A-Za-z0-9]{24}$/) });
    await logMessage({ bookingId: b, channel: "WHATSAPP", body: "Hi, thank you!" });
    expect((await get(id)).status).toBe("DRAFT");
    await logMessage({ bookingId: b, channel: "WHATSAPP", body: `Payment reminder\nInvoice: https://app.test/i/${inv.token}` });
    expect(await get(id)).toMatchObject({ status: "SENT", versions: [expect.objectContaining({ n: 1, mode: "INVOICE" })] });
  });
});

describe("xoá invoice", () => {
  it("chỉ xoá bản chưa ai nhận, chưa có tiền", async () => {
    const paid = await make();
    await pay(paid.b, paid.id, 100, { needsConfirm: true });
    expect((await IV.deleteInvoice(paid.id)).error).toMatch(/đã có tiền/);
    const opened = await make();
    await IV.recordInvoiceView((await get(opened.id)).token);
    expect((await IV.deleteInvoice(opened.id)).error).toMatch(/đã gửi/);
    const sent = await make();
    await IV.markInvoiceSent(sent.id, "INVOICE");
    expect((await IV.deleteInvoice(sent.id)).error).toMatch(/đã gửi/);
    const fresh = await make();
    expect(await IV.deleteInvoice(fresh.id)).toEqual({ ok: true });
    expect(await get(fresh.id)).toBeUndefined();
  });
});

describe("lấy theo giá booking", () => {
  it("cọc đã trả đủ giữ nguyên là đã trả, phần tăng dồn sang đợt còn lại", async () => {
    const { b, id } = await make();
    await pay(b, id, 300);
    await q("UPDATE app.booking SET land_tour_vn = 1600, adults = 4 WHERE id = $1", [b]);
    expect(await IV.syncInvoiceWithBooking(id)).toEqual({ ok: true });
    const d = await db();
    const f = computeView(d, d.bookings.find((x) => x.id === b)!).finance;
    expect(f.dues.map((x) => [x.owed, x.state])).toEqual([[0, "PAID"], [1300, "UPCOMING"]]);
    expect(f.overdue).toBe(0);
  });
});

describe("mẫu tin nhắc trả tiền", () => {
  const body = async (name: string) => (await db()).messageTemplates.find((t) => t.name === name)!;
  it("đúng số và tiền tệ trên invoice, có link và số booking, không có code tour", async () => {
    const { b, id } = await make({ currency: "VND", fxRate: 1, landTourVN: 25_500_000 });
    await IV.deleteInvoice(id);
    const usd = (await IV.createInvoice(b, "USD")).id!;
    const d = await db(), bk = d.bookings.find((x) => x.id === b)!;
    const vars = messageVars({ customer: bk.customerName, bookingNo: bk.bookingNo, sales: "S", ...(await bookingMoneyVars(d, bk, D)) });
    const t = await body("Payment reminder");
    const text = renderTemplate(`${t.subject}\n${t.body}`, vars);
    expect(text).toContain(`the payment of ${vars.next_due_amount} for your booking ${bk.bookingNo} is due on`);
    expect(text).toContain("Paid so far: $0 · Balance: $1,000.");
    expect(text).toContain(`/i/${(await get(usd)).token}`);
    expect(text).not.toMatch(/\[|TEST|VND/);
    // Khách báo đã trả cọc, chờ xác nhận: nhắc đợt sau, tính cả khoản đang chờ
    await pay(b, usd, 300, { needsConfirm: true });
    const d2 = await db();
    expect(messageVars({ customer: "x", ...(await bookingMoneyVars(d2, bk, D)) })).toMatchObject({ paid: "$300", balance: "$700", next_due_amount: "$700" });
  });
  it("mẫu gốc không còn code tour", async () => {
    for (const t of (await db()).messageTemplates) expect(`${t.subject} ${t.body}`).not.toContain("{{code}}");
    expect((await body("Booking confirmed & deposit")).body).toContain("Your booking {{booking_no}} from");
  });
});
