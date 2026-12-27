import { beforeAll, describe, expect, it, vi } from "vitest";

/** Lưu chuyến bay đọc từ vé: thêm / cập nhật / trùng / quyền */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { saveFlights } from "@/app/actions/trip-info";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import type { User } from "@/lib/domain/types";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 30_000 });
const q = async <S = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<S>(t, p);
let sales: User, other: User, bk = "", ids: string[] = [];
const list = async () => (await db()).flights.filter((f) => f.bookingId === bk).sort((a, b) => a.depDate.localeCompare(b.depDate));
const row = (o = {}) => ({ flightNo: "PR 591", depAirport: "mnl", arrAirport: "HAN", depDate: "2027-01-10", depTime: "21:40", arrDate: "2027-01-11", arrTime: "00:05", pnr: "abc123", bookedBy: "CUSTOMER", travellerIds: [ids[0]], ...o });

beforeAll(async () => {
  [sales, other] = (await db()).users.filter((u) => u.active && u.role === "SALES");
  bk = (await q<{ id: string }>("INSERT INTO app.booking (code, customer_name, sales_id, adults, closed_at, start_date, end_date, land_tour_vn) VALUES ('110127-S5-CLARA-5D-2P','Clara',$1,2,'2026-12-01','2027-01-11','2027-01-15',1000000) RETURNING id", [sales.id]))[0].id;
  ids = (await q<{ id: string }>("INSERT INTO app.traveller (booking_id, name) VALUES ($1,'DELA CRUZ MARIA'),($1,'SMITH JOHN') RETURNING id", [bk])).map((x) => x.id);
});

describe("saveFlights", () => {
  it("sales khác không ghi được; chuyến sai không ghi nửa chừng", async () => {
    expect((await actAs(other.id, () => saveFlights(bk, [row()]))).error).toBeTruthy();
    expect((await actAs(sales.id, () => saveFlights(bk, [row(), row({ flightNo: "VN1", depAirport: "BKK", arrAirport: "MNL" })]))).error).toContain("Chuyến 2");
    expect((await actAs(sales.id, () => saveFlights(bk, [row({ depTime: "" })]))).error).toContain("Chuyến 1");
    expect(await list()).toHaveLength(0);
  });
  it("thêm: tự xếp loại, chuẩn hoá; bấm lần hai không thêm trùng", async () => {
    expect(await actAs(sales.id, () => saveFlights(bk, [row(), row({ flightNo: "VN220", depAirport: "HAN", arrAirport: "SGN", depDate: "2027-01-13", arrDate: "2027-01-13", depTime: "10:00", arrTime: "12:10", travellerIds: ids })]))).toEqual({ added: 2, updated: 0, skipped: [] });
    expect(await list()).toMatchObject([{ direction: "ARRIVAL", flightNo: "PR591", depAirport: "MNL", pnr: "ABC123", travellerIds: [ids[0]] }, { direction: "DOMESTIC", travellerIds: [] }]);
    expect(await actAs(sales.id, () => saveFlights(bk, [row({ flightNo: "PR0591" })]))).toMatchObject({ added: 0, skipped: ["PR0591"] });
  });
  it("cập nhật chuyến có sẵn: đổi giờ, đủ người = cả đoàn, giữ ghi chú; nhớ file đã lưu", async () => {
    const f = (await list())[0];
    await q("UPDATE app.booking_flight SET note = 'Xe lăn' WHERE id = $1", [f.id]);
    expect(await actAs(sales.id, () => saveFlights(bk, [row({ flightId: f.id, arrTime: "00:35", travellerIds: ids })], ["file:1"]))).toMatchObject({ added: 0, updated: 1 });
    expect((await list())[0]).toMatchObject({ arrTime: "00:35", travellerIds: [], note: "Xe lăn", pnr: "ABC123" });
    expect((await q<{ detail: unknown }>("SELECT detail FROM app.audit_log WHERE entity = 'booking_flight' AND entity_id = $1 AND action = 'ticket_saved'", [bk])).map((x) => x.detail)).toEqual([{ files: ["file:1"] }]);
    // Không có gì đổi thì không ghi
    expect(await actAs(sales.id, () => saveFlights(bk, [row({ flightId: f.id, arrTime: "00:35", travellerIds: ids })]))).toMatchObject({ updated: 0 });
    // Chuyến vừa bị xoá: bỏ qua, không ghi file là đã lưu
    expect(await actAs(sales.id, () => saveFlights(bk, [row({ flightId: "00000000-0000-4000-8000-000000000000", depDate: "2027-01-09", arrDate: "2027-01-10" })], ["file:2"]))).toMatchObject({ added: 0, skipped: ["PR591"] });
    expect(await q("SELECT 1 FROM app.audit_log WHERE action = 'ticket_saved' AND entity_id = $1", [bk])).toHaveLength(1);
  });
});
