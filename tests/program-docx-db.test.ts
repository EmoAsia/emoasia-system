import JSZip from "jszip";
import sharp from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";

/** File Word của chương trình gửi khách: cùng nội dung với trang web, quyền như trang xem trước */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => { throw new Error("404"); } }));
const me = vi.hoisted(() => ({ user: undefined as unknown }));
vi.mock("@/lib/session", async (load) => ({ ...(await load<object>()), currentUser: async () => me.user }));
vi.mock("@/lib/safe-image", async (load) => ({ ...(await load<object>()), fetchJpeg: async (u: string, w: number, h: number) => (u.includes("broken") ? undefined : sharp({ create: { width: w, height: h, channels: 3, background: "#38a" } }).jpeg().toBuffer()) }));
import { GET } from "@/app/api/quotes/[id]/docx/route";
import { db } from "@/lib/data/repo";
import { DEMO_TOKENS } from "@/lib/data/seed";
import { sql } from "@/lib/data/sql";
import { isPublicAddress } from "@/lib/safe-image";

vi.setConfig({ testTimeout: 30_000 });
let id = "", no: string | undefined = "", admin: unknown;
const get = (x: string) => GET(new Request("http://t"), { params: Promise.resolve({ id: x }) });
const open = async (r: Response) => JSZip.loadAsync(await r.arrayBuffer());
const textOf = (xml: string) => [...xml.replace(/<\/w:p>/g, "<w:t>\n</w:t>").matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("").replace(/&amp;/g, "&");

beforeAll(async () => {
  const d = await db();
  id = d.quotes.find((y) => y.shareToken === DEMO_TOKENS.quoteRv1)!.id;
  no = d.bookings.find((y) => y.id === d.quotes.find((z) => z.shareToken === DEMO_TOKENS.confirmedTrip)!.bookingId)!.bookingNo;
  admin = d.users.find((u) => u.role === "ADMIN" && u.active !== false);
  await (await sql()).query("UPDATE app.quote_day SET image_url = $2 WHERE quote_id = $1 AND day_no = 1", [id, "https://a.test/1.webp | Old Quarter\nhttps://a.test/2.jpg\nhttps://a.test/broken.jpg"]);
}, 120_000);

describe("xuất Word", () => {
  it("đủ các phần theo thứ tự, có ảnh (bỏ ảnh lỗi), logo ở đầu trang", async () => {
    me.user = admin;
    const r = await get(id);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toBe(`attachment; filename="EmoAsia Travel - 4D Hanoi - Ninh Binh - Lan Ha Bay - ${no} - RV1.docx"`);
    const zip = await open(r);
    const xml = await zip.file("word/document.xml")!.async("string"), text = textOf(xml);
    const heads = ["BRIEF ITINERARY", "DETAILED ITINERARY", "TOUR PRICES", "SELECTED ACCOMMODATIONS", "INCLUSION & EXCLUSION", "CANCELLATION"].map((h) => text.indexOf(h));
    expect(heads.every((x) => x > 0)).toBe(true);
    expect([...heads].sort((a, b) => a - b)).toEqual(heads);
    expect(text).toContain("Total package");
    expect(text).toContain("Notes:");
    expect(text).toContain("Old Quarter");
    expect(text).not.toMatch(/undefined|\{\{|Confirm this trip/);
    expect(xml.match(/<pic:pic /g)).toHaveLength(2);
    expect(await zip.file("word/header1.xml")!.async("string")).toContain("<pic:pic ");
  });
  it("chưa đăng nhập, không có quyền hoặc id lạ thì không tải được", async () => {
    me.user = undefined;
    expect((await get(id)).status).toBe(403);
    me.user = { ...(admin as object), role: "USER" };
    expect((await get(id)).status).toBe(403);
    me.user = admin;
    expect((await get("nope")).status).toBe(403);
  });
  it("không tải ảnh từ địa chỉ nội bộ", () => {
    expect(["10.0.0.1", "127.0.0.1", "169.254.169.254", "::1", "::ffff:10.0.0.1", "fd00::1", "2002:7f00:1::"].some(isPublicAddress)).toBe(false);
    expect(["8.8.8.8", "2606:4700::1111"].every(isPublicAddress)).toBe(true);
  });
});
