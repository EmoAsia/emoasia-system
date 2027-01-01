import { generateKeyPairSync } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Thao tác MCP fill_passports: tự đọc + lưu hộ chiếu từ Drive, chỉ trả số lượng, không đọc lại file đã đọc */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
const ai = vi.hoisted(() => ({ calls: 0, next: [] as unknown[], fail: "" }));
vi.mock("@/lib/ai/passport", async () => {
  const { ScanError } = await import("@/lib/ai/scan");
  return { readPassports: async (f: { data: Buffer }) => { ai.calls++; if (ai.fail) throw new ScanError(ai.fail); return { passports: JSON.parse(f.data.toString().slice(5)), usage: { input: 1, output: 1 } }; } };
});
/** Ảnh trong chat: link → nội dung; không có trong bảng = link hết hạn */
const photos = vi.hoisted(() => new Map<string, unknown[]>());
vi.mock("@/lib/safe-image", () => ({ downloadImage: async (u: string) => { const x = photos.get(u); if (!x) throw new Error("HTTP 403"); return Buffer.from(`%PDF-${JSON.stringify(x)}`); } }));
import { dbWithCatalog, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { mrzDigit } from "@/lib/domain/passport";
import type { User } from "@/lib/domain/types";
import { runAction } from "@/lib/mcp/actions";

vi.setConfig({ testTimeout: 30_000 });
const q = async <S = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<S>(t, p);
const F = "application/vnd.google-apps.folder", CODE = "100127-S5-LEE-5D-7P";
let files: { id: string; name: string; mimeType: string; parents?: string[]; body?: unknown[] }[] = [];
let sales: User, other: User, bk = "";

/** Hộ chiếu bịa có MRZ hợp lệ */
const pass = (sur: string, given: string, no: string, o: Record<string, unknown> = {}) => {
  const n = no.padEnd(9, "<"), exp = "300101";
  return {
    surname: sur, givenNames: given, middleName: null, sex: "F", dob: "1980-01-02", passportNo: no, passportIssued: "2020-01-01", passportExpiry: "2030-01-01", nationality: "Australia",
    mrzLine1: `P<AUS${sur}<<${given}`.padEnd(44, "<"), mrzLine2: `${n}${mrzDigit(n)}AUS800102${mrzDigit("800102")}F${exp}${mrzDigit(exp)}`.padEnd(44, "0"), ...o,
  };
};
const file = (id: string, ...body: unknown[]) => ({ id, name: `${id}.pdf`, mimeType: "application/pdf", parents: ["passfolder00001"], body });
const run = (u = sales, args: Record<string, unknown> = {}) => dbWithCatalog().then((d) => runAction(u.id, d, "http://x", { action: "fill_passports", args: { bookingId: bk, ...args } })) as Promise<Record<string, never>>;
const list = async () => (await db()).travellers.filter((t) => t.bookingId === bk);

beforeAll(async () => {
  [sales, other] = (await db()).users.filter((u) => u.active && u.role === "SALES");
  await q("UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{\"passportScan\": true}')");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_JSON", JSON.stringify({ client_email: "app@example.com", private_key: privateKey }));
  vi.stubGlobal("fetch", async (u: string) => {
    const url = new URL(u);
    if (url.host === "oauth2.googleapis.com") return Response.json({ access_token: "t", expires_in: 3600 });
    const id = url.pathname.split("/files/")[1], hit = files.find((f) => f.id === id);
    if (id) return !hit ? new Response("{}", { status: 404 }) : url.searchParams.get("alt") === "media" ? new Response(`%PDF-${JSON.stringify(hit.body)}`) : Response.json(hit);
    const s = url.searchParams.get("q")!, parent = s.match(/^'([^']+)' in parents/)?.[1], words = [...s.matchAll(/name contains '([^']+)'/g)].map((x) => x[1]);
    return Response.json({ files: files.filter((f) => (parent ? f.parents?.[0] === parent : f.mimeType === F && words.some((w) => f.name.includes(w)))) });
  });
});
beforeEach(async () => {
  ai.calls = 0; ai.fail = "";
  await q("DELETE FROM app.booking WHERE code = $1", [CODE]);
  bk = (await q<{ id: string }>("INSERT INTO app.booking (code, customer_name, sales_id, adults, closed_at, start_date, end_date, land_tour_vn) VALUES ($1,'Lee',$2,7,'2026-12-01','2027-01-10','2027-01-14',1000000) RETURNING id", [CODE, sales.id]))[0].id;
  files = [{ id: "tourfolder00001", name: CODE, mimeType: F }, { id: "passfolder00001", name: "PASSPORT", mimeType: F, parents: ["tourfolder00001"] }];
});

describe("fill_passports", () => {
  it("lưu bản chắc chắn, đếm bản cần xem; không lộ tên / số hộ chiếu; gọi lại không đọc lại", async () => {
    await q("INSERT INTO app.traveller (booking_id, name) VALUES ($1,'Ann Lee')", [bk]);
    files.push(file("a", pass("LEE", "ANN", "N1111111")), file("b", pass("KIM", "BO", "N2222222")), file("c", pass("PARK", "CY", "N3333333", { mrzLine2: null })), file("d"));
    const r = await run();
    expect(r).toMatchObject({ ok: true, read: 4, saved: 2, added: 1, updated: 1, review: { unclear: 1 }, noPassport: 1, failed: 0, remaining: 0, guests: { pax: 7, listed: 2, withPassport: 2 } });
    expect(JSON.stringify(r)).not.toMatch(/N\d{7}|LEE|KIM|PARK|\.pdf/i);
    expect((await list()).map((t) => [t.name, t.passportNo, t.passportIssued]).sort()).toEqual([["KIM BO", "N2222222", "2020-01-01"], ["LEE ANN", "N1111111", "2020-01-01"]]);
    expect(await run()).toMatchObject({ read: 0, remaining: 0, waitingReview: 2 });
    expect(ai.calls).toBe(4);
  });
  it("nhiều file: mỗi lần 5, gọi tiếp tới hết", async () => {
    const names = ["ADA", "BEA", "CIA", "DOT", "EVE", "FAY", "GIA"];
    names.forEach((n, i) => files.push(file(`f${i}`, pass(`SUR${"ABCDEFG"[i]}`, n, `N000000${i + 1}`))));
    expect(await run()).toMatchObject({ read: 5, added: 5, remaining: 2 });
    expect(await run()).toMatchObject({ read: 2, added: 2, remaining: 0, guests: { pax: 7, listed: 7, withPassport: 7 } });
    expect(ai.calls).toBe(7);
  });
  it("không có thư mục đúng code: trả gợi ý, không tự đọc; chọn rồi mới đọc", async () => {
    files[0].name = "120127-S5-LEE-5D-7P";
    files.push(file("a", pass("LEE", "ANN", "N1111111")));
    expect(await run()).toMatchObject({ folders: [{ id: "tourfolder00001", name: "120127-S5-LEE-5D-7P" }], read: 0 });
    expect(ai.calls).toBe(0);
    expect(await run(sales, { folder: "https://drive.google.com/drive/folders/tourfolder00001" })).toMatchObject({ added: 1 });
  });
  it("sales khác không chạy được; Claude lỗi thì báo và lần sau đọc lại được", async () => {
    files.push(file("a", pass("LEE", "ANN", "N1111111")));
    await expect(run(other)).rejects.toThrow("quyền");
    ai.fail = "Khoá Claude API không dùng được, báo Quản trị";
    await expect(run()).rejects.toThrow("Khoá Claude API");
    expect(await list()).toHaveLength(0);
    ai.fail = "";
    expect(await run()).toMatchObject({ added: 1, remaining: 0 });
  });
});

describe("fill_passports từ chat Pancake", () => {
  let reqId = "", conv = "", n = 0;
  const U = "https://content.pancake.vn/";
  const msg = async (at: string, atts: unknown[], fromCustomer = true) =>
    q("INSERT INTO app.chat_message (conversation_id, external_id, from_customer, sender_name, attachments, sent_at) VALUES ($1,$2,$3,'Lee',$4,$5)", [conv, `pp-${++n}`, fromCustomer, JSON.stringify(atts), at]);
  const photo = (id: string, ...body: unknown[]) => { photos.set(U + id, body); return { type: "photo", url: U + id }; };
  const chat = (u = sales) => run(u, { source: "chat" });

  beforeEach(async () => {
    photos.clear();
    await q("DELETE FROM app.chat_conversation WHERE external_id = 'pp-conv'");
    reqId = (await q<{ id: string }>("INSERT INTO app.request (code, customer_name, sales_id, booking_id, received_at) VALUES ($1,'Lee',$2,$3,'2026-10-01') RETURNING id", [`PP-${++n}`, sales.id, bk]))[0].id;
    await q("UPDATE app.booking SET request_id = $1 WHERE id = $2", [reqId, bk]);
    const [ch] = await q<{ id: string }>("SELECT id FROM app.integration_channel LIMIT 1");
    conv = (await q<{ id: string }>("INSERT INTO app.chat_conversation (channel_id, external_id, type, customer_name, status, request_id) VALUES ($1,'pp-conv','INBOX','Lee','LINKED',$2) RETURNING id", [ch.id, reqId]))[0].id;
    await q("INSERT INTO app.chat_conversation_request (conversation_id, request_id) VALUES ($1,$2)", [conv, reqId]);
  });

  it("đọc ảnh + PDF của khách, bỏ tin của trang / sticker; chỉ trả số lượng; gọi lại không đọc lại", async () => {
    await msg("2026-12-01T01:00:00Z", [photo("a", pass("LEE", "ANN", "N1111111")), photo("view")]);
    photos.set(`${U}b.pdf`, [pass("KIM", "BO", "N2222222")]);
    await msg("2026-12-02T01:00:00Z", [{ name: "b.pdf", mime_type: "application/pdf", file_url: `${U}b.pdf` }]);
    await msg("2026-12-03T01:00:00Z", [photo("c", pass("PARK", "CY", "N3333333", { mrzLine2: null }))]);
    await msg("2026-12-03T02:00:00Z", [{ ...photo("s", pass("NO", "WAY", "N4444444")), type: "sticker" }]);
    await msg("2026-12-03T03:00:00Z", [photo("staff", pass("NO", "WAY", "N4444444"))], false);
    const r = await chat();
    expect(r).toMatchObject({ read: 4, added: 2, review: { unclear: 1 }, noPassport: 1, failed: 0, remaining: 0, waitingReview: 1, reviewAt: ["2026-12-03T01:00:00Z"], unavailable: 0 });
    expect(JSON.stringify(r)).not.toMatch(/N\d{7}|LEE|KIM|PARK|pancake/i);
    expect(await chat()).toMatchObject({ read: 0, remaining: 0, waitingReview: 1, reviewAt: ["2026-12-03T01:00:00Z"] });
    expect(ai.calls).toBe(4);
  });
  it("link hết hạn không chặn ảnh cũ hơn; có link mới thì đọc", async () => {
    await msg("2026-12-01T01:00:00Z", [photo("a", pass("LEE", "ANN", "N1111111"))]);
    for (let i = 0; i < 5; i++) await msg(`2026-12-02T0${i}:00:00Z`, [{ type: "photo", url: `${U}old${i}` }]);
    expect(await chat()).toMatchObject({ read: 0, failed: 0, remaining: 1, unavailable: 5 });
    expect(await chat()).toMatchObject({ read: 1, added: 1, remaining: 0, unavailable: 5 });
    await q("UPDATE app.chat_message SET attachments = $2 WHERE conversation_id = $1 AND sent_at = '2026-12-02T00:00:00Z'", [conv, JSON.stringify([photo("new", pass("KIM", "BO", "N2222222"))])]);
    expect(await chat()).toMatchObject({ read: 1, added: 1, unavailable: 4 });
  });
  it("khách quay lại: không lấy hộ chiếu của chuyến trước; đủ hộ chiếu thì không đọc nữa", async () => {
    const old = (await q<{ id: string }>("INSERT INTO app.request (code, customer_name, sales_id, received_at) VALUES ($1,'Lee',$2,'2026-09-01') RETURNING id", [`PP-${++n}`, sales.id]))[0].id;
    await q("INSERT INTO app.chat_conversation_request (conversation_id, request_id, until) VALUES ($1,$2,'2026-11-01')", [conv, old]);
    await msg("2026-10-01T01:00:00Z", [photo("old", pass("EX", "PAL", "N9999999"))]);
    await msg("2026-12-01T01:00:00Z", [photo("a", pass("LEE", "ANN", "N1111111"))]);
    expect(await chat()).toMatchObject({ read: 1, added: 1, remaining: 0 });
    await q("UPDATE app.booking SET adults = 1 WHERE id = $1", [bk]);
    await msg("2026-12-05T01:00:00Z", [photo("view")]);
    expect(await chat()).toMatchObject({ read: 0, remaining: 0 });
    expect(ai.calls).toBe(1);
  });
  it("sales khác bị chặn; chưa gắn chat, sai source thì báo", async () => {
    await msg("2026-12-01T01:00:00Z", [photo("a", pass("LEE", "ANN", "N1111111"))]);
    await expect(chat(other)).rejects.toThrow("quyền");
    await expect(run(sales, { source: "email" })).rejects.toThrow();
    await q("DELETE FROM app.chat_conversation WHERE id = $1", [conv]);
    await expect(chat()).rejects.toThrow("chưa gắn hội thoại");
    expect(ai.calls).toBe(0);
  });
});

describe("save_travellers", () => {
  const save = (u: User, travellers: unknown) => dbWithCatalog().then((d) => runAction(u.id, d, "http://x", { action: "save_travellers", args: { bookingId: bk, travellers } }));
  it("lưu cả đoàn một lần: điền khách có sẵn, thêm khách mới, bỏ qua số trùng; sales khác bị chặn", async () => {
    const id = (await q<{ id: string }>("INSERT INTO app.traveller (booking_id, name, note) VALUES ($1,'Ann','ăn chay') RETURNING id", [bk]))[0].id;
    const rows = [
      { travellerId: id, name: "LEE ANN", sex: "F", dob: "1980-01-02", passportNo: "N1111111", nationality: "Australia", passportIssued: "2020-01-01", passportExpiry: "2030-01-01" },
      { name: "KIM BO", passportNo: "N2222222" }, { name: "KIM BO", passportNo: "N2222222" },
    ];
    await expect(save(other, rows)).rejects.toThrow("quyền");
    expect(await save(sales, rows)).toMatchObject({ ok: true, added: 1, updated: 1, skipped: ["KIM BO"] });
    const now = await list();
    expect(now).toHaveLength(2);
    expect(now.find((t) => t.id === id)).toMatchObject({ name: "LEE ANN", passportNo: "N1111111", note: "ăn chay", passportIssued: "2020-01-01" });
    await expect(save(sales, "sai")).rejects.toThrow();
  });
});
