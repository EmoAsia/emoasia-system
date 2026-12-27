import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/** Đọc hộ chiếu: lưu vào danh sách đoàn (trùng, ghép khách, quyền) và chỉ đọc được file Drive trong thư mục của tour */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { savePassports } from "@/app/actions/bookings";
import { loadDocFolder } from "@/app/actions/passports";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { downloadTourFile } from "@/lib/google/drive";
import { tourRefs } from "@/lib/domain/passport";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 30_000 });
const q = async <S = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<S>(t, p);
const CODE = "010127-S5-ERIKA-5D-2P";
let sales: User, other: User, bk = "";
const list = async () => (await db()).travellers.filter((t) => t.bookingId === bk);

beforeAll(async () => {
  const s = (await db()).users.filter((u) => u.active && u.role === "SALES");
  [sales, other] = s;
  bk = (await q<{ id: string }>(
    "INSERT INTO app.booking (code, customer_name, sales_id, adults, closed_at, start_date, end_date, land_tour_vn) VALUES ($1,'Erika',$2,2,$3,$4,$5,1000000) RETURNING id",
    [CODE, sales.id, todayISO(), addDays(todayISO(), 30), addDays(todayISO(), 34)]))[0].id;
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("savePassports", () => {
  const row = { name: "Eriksson Anna", sex: "F", dob: "1974-08-12", passportNo: "L898902C3", passportIssued: "2020-04-16", passportExpiry: "2030-04-15", nationality: "Australia" };
  it("sales khác không ghi được", async () => {
    expect((await actAs(other.id, () => savePassports(bk, [row]))).error).toBeTruthy();
    expect(await list()).toHaveLength(0);
  });
  it("thêm mới; lưu lại lần hai không thêm trùng", async () => {
    expect(await actAs(sales.id, () => savePassports(bk, [row]))).toEqual({ added: 1, updated: 0, skipped: [] });
    expect(await actAs(sales.id, () => savePassports(bk, [row]))).toMatchObject({ added: 0, skipped: ["ERIKSSON ANNA"] });
    expect(await list()).toMatchObject([{ passportIssued: "2020-04-16", passportExpiry: "2030-04-15" }]);
  });
  it("ghép khách có sẵn: điền ô có, ô trống không xoá ghi chú / số cũ", async () => {
    const id = (await q<{ id: string }>("INSERT INTO app.traveller (booking_id, name, note, nationality) VALUES ($1,'JOHN DOE','Ăn chay','Canada') RETURNING id", [bk]))[0].id;
    expect(await actAs(sales.id, () => savePassports(bk, [{ name: "DOE JOHN", passportNo: "x1 234567", travellerId: id }]))).toMatchObject({ updated: 1, added: 0 });
    expect((await list()).find((t) => t.id === id)).toMatchObject({ name: "DOE JOHN", passportNo: "X1234567", note: "Ăn chay", nationality: "Canada" });
    expect((await actAs(sales.id, () => savePassports(bk, [{ ...row, travellerId: id }, { ...row, passportNo: "A1111111", travellerId: id }]))).error).toContain("cùng một khách");
  });
});

describe("Drive", () => {
  const F = "application/vnd.google-apps.folder";
  const files: Record<string, { id: string; name: string; mimeType: string; parents?: string[]; md5Checksum?: string }> = Object.fromEntries([
    { id: "root", name: "Tours", mimeType: F },
    { id: "tourfolder0001", name: `${CODE} Erika`, mimeType: F, parents: ["root"] },
    { id: "sub", name: "Passport", mimeType: F, parents: ["tourfolder0001"] },
    { id: "pp1", name: "IMG_1.jpg", mimeType: "image/jpeg", parents: ["sub"] },
    { id: "inv", name: "Invoice.pdf", mimeType: "application/pdf", parents: ["tourfolder0001"] },
    { id: "otherfolder001", name: "020227-S2-BOB-5D-2P", mimeType: F, parents: ["root"] },
    { id: "linkfolder0001", name: "Gia đình Erika", mimeType: F, parents: ["root"] },
    { id: "pp3", name: "IMG_3.jpg", mimeType: "image/jpeg", parents: ["linkfolder0001"] },
    { id: "pp2", name: "bob.jpg", mimeType: "image/jpeg", parents: ["otherfolder001"] },
  ].map((f) => [f.id, f]));
  const connect = () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_JSON", JSON.stringify({ client_email: "app@example.com", private_key: privateKey }));
    vi.stubGlobal("fetch", async (u: string) => {
      const url = new URL(u);
      if (url.host === "oauth2.googleapis.com") return Response.json({ access_token: "t", expires_in: 3600 });
      const id = url.pathname.split("/files/")[1];
      if (id) return url.searchParams.get("alt") === "media" ? new Response("jpg") : files[id] ? Response.json(files[id]) : new Response("{}", { status: 404 });
      const query = url.searchParams.get("q")!;
      const parent = query.match(/^'([^']+)' in parents/)?.[1];
      const words = [...query.matchAll(/name contains '([^']+)'/g)].map((x) => x[1].toUpperCase());
      return Response.json({ files: Object.values(files).filter((f) => (parent ? f.parents?.[0] === parent : f.mimeType === F && words.some((w) => f.name.toUpperCase().includes(w)))) });
    });
  };
  it("chưa có service account → báo chưa nối", async () => {
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_JSON", "");
    expect(await actAs(sales.id, () => loadDocFolder(bk, "passport"))).toEqual({ off: true });
  });
  it("tự tìm thư mục theo code; chỉ chọn sẵn file trong thư mục con hộ chiếu", async () => {
    connect();
    const r = await actAs(sales.id, () => loadDocFolder(bk, "passport"));
    expect(r.folders?.map((f) => f.name)).toEqual([`${CODE} Erika`]);
    expect(r.folders![0].files.map((f) => [f.id, f.pick, f.saved])).toEqual([["inv", false, false], ["pp1", true, false]]);
  });
  it("file đã lưu: không chọn sẵn; thay ảnh khác thì tính là file mới; khách vừa bị xoá thì không ghi đã lưu", async () => {
    connect();
    const pp1 = async () => (await actAs(sales.id, () => loadDocFolder(bk, "passport"))).folders![0].files.find((f) => f.id === "pp1")!;
    const key = (await pp1()).key;
    const row = { name: "NGUYEN TEST", passportNo: "T7654321", file: key };
    await actAs(sales.id, () => savePassports(bk, [{ ...row, travellerId: "00000000-0000-4000-8000-000000000000" }], [key]));
    expect((await pp1()).saved).toBe(false);
    expect(await actAs(sales.id, () => savePassports(bk, [row], [key]))).toMatchObject({ added: 1 });
    expect(await pp1()).toMatchObject({ pick: false, saved: true });
    const log = await q<{ detail: unknown }>("SELECT detail FROM app.audit_log WHERE entity_id = $1 AND action = 'passport_saved'", [bk]);
    expect(log.map((x) => x.detail)).toEqual([{ files: [key] }]);
    files.pp1.md5Checksum = "moi";
    expect(await pp1()).toMatchObject({ pick: true, saved: false });
  });
  it("không có thư mục đúng code: gợi ý gần giống; tìm theo tên; bỏ thư mục của booking khác", async () => {
    connect();
    const was = files.tourfolder0001.name;
    files.tourfolder0001.name = "050127-S5-ERIKA-5D-3P";
    files.lead = { id: "leadfolder0001", name: "NA0227S5ERIKA", mimeType: F, parents: ["root"] };
    files.taken = { id: "takenfolder001", name: "030127-S5-ERIKA-9D-9P", mimeType: F, parents: ["root"] };
    await q("INSERT INTO app.booking (code, customer_name, sales_id, adults, closed_at, start_date, end_date, land_tour_vn) VALUES ('030127-S5-ERIKA-9D-9P','Erika khac',$1,9,$2,$3,$4,1000000)", [other.id, todayISO(), addDays(todayISO(), 60), addDays(todayISO(), 68)]);
    try {
      const near = await actAs(sales.id, () => loadDocFolder(bk, "passport"));
      expect(near).toMatchObject({ folders: [], choice: { by: "near", others: 1 } });
      expect(near.choice!.list.map((f) => f.name)).toEqual(expect.arrayContaining(["050127-S5-ERIKA-5D-3P", "NA0227S5ERIKA"]));
      expect(near.choice!.list).not.toContainEqual(expect.objectContaining({ id: "takenfolder001" }));
      const byName = await actAs(sales.id, () => loadDocFolder(bk, "passport", { name: "Gia đình" }));
      expect(byName.choice).toMatchObject({ by: "name", list: [{ id: "linkfolder0001" }] });
      // Chọn trong danh sách = mở theo id
      expect((await actAs(sales.id, () => loadDocFolder(bk, "passport", { link: "tourfolder0001x" }))).error).toBeTruthy();
      expect((await actAs(sales.id, () => loadDocFolder(bk, "passport", { link: "https://drive.google.com/drive/folders/tourfolder0001" }))).folders).toMatchObject([{ id: "tourfolder0001", noCode: true }]);
    } finally { files.tourfolder0001.name = was; delete files.lead; delete files.taken; }
  });
  it("vé máy bay: chỉ chọn sẵn file vé, không chọn vé xe / hộ chiếu", async () => {
    connect();
    files.fl = { id: "fl", name: "FLIGHT HCMC - HN", mimeType: F, parents: ["tourfolder0001"] };
    files.t1 = { id: "t1", name: "abc.png", mimeType: "image/png", parents: ["fl"] };
    files.bus = { id: "bus", name: "Bus tickets", mimeType: F, parents: ["tourfolder0001"] };
    files.t2 = { id: "t2", name: "e-ticket.pdf", mimeType: "application/pdf", parents: ["bus"] };
    try {
      const pick = async (kind: "ticket" | "passport") => (await actAs(sales.id, () => loadDocFolder(bk, kind))).folders![0].files.filter((f) => f.pick).map((f) => f.id);
      expect(await pick("ticket")).toEqual(["t1"]);
      expect(await pick("passport")).toEqual(["pp1"]);
      delete files.t1;
      expect(await pick("ticket")).toEqual([]);
      // Không có thư mục hộ chiếu: chọn mọi ảnh, trừ ảnh vé
      files.t1 = { id: "t1", name: "abc.png", mimeType: "image/png", parents: ["fl"] };
      files.sub.name = "Gia đình";
      expect(await pick("passport")).toEqual(["pp1"]);
    } finally { files.sub.name = "Passport"; for (const k of ["fl", "t1", "bus", "t2"]) delete files[k]; }
  });
  it("dán link thư mục không có code: mở được, có nhắc; file ngoài thư mục đó thì không", async () => {
    connect();
    const r = await actAs(sales.id, () => loadDocFolder(bk, "passport", { link: "https://drive.google.com/drive/folders/linkfolder0001" }));
    expect(r.folders).toMatchObject([{ id: "linkfolder0001", noCode: true, files: [{ id: "pp3", pick: true }] }]);
    const tour = tourRefs({ id: bk, code: CODE }, []);
    expect((await downloadTourFile("pp3", tour, "linkfolder0001")).toString()).toBe("jpg");
    await expect(downloadTourFile("pp3", tour)).rejects.toThrow("không nằm trong thư mục");
  });
  it("link / file của tour khác bị từ chối", async () => {
    connect();
    const BOB = "020227-S2-BOB-5D-2P";
    await q("INSERT INTO app.booking (code, customer_name, sales_id, adults, closed_at, start_date, end_date, land_tour_vn) VALUES ($1,'Bob',$2,2,$3,$4,$5,1000000)", [BOB, other.id, todayISO(), addDays(todayISO(), 60), addDays(todayISO(), 64)]);
    const tour = tourRefs({ id: bk, code: CODE }, [{ id: "x", code: BOB }]);
    expect((await actAs(sales.id, () => loadDocFolder(bk, "passport", { link: "https://drive.google.com/drive/folders/otherfolder001" }))).error).toContain("của booking khác");
    await expect(downloadTourFile("pp2", tour, "root")).rejects.toThrow("không nằm trong thư mục");
    expect((await downloadTourFile("pp1", tour)).toString()).toBe("jpg");
  });
});
