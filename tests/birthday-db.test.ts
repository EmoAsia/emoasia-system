import { beforeAll, describe, expect, it, vi } from "vitest";

/** Nhắc sinh nhật: báo điều hành khi lưu ngày sinh, đánh dấu đã chuẩn bị */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { savePassports, sendToOps, setBirthdayDone } from "@/app/actions/bookings";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import type { User } from "@/lib/domain/types";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 30_000 });
const q = async <S = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<S>(t, p);
let sales: User, ops: User;
const mk = async (code: string, sent: boolean) => (await q<{ id: string }>(
  "INSERT INTO app.booking (code, customer_name, sales_id, ops_owner_id, ops_status, adults, closed_at, start_date, end_date, land_tour_vn) VALUES ($1,'Lee',$2,$3,$4,4,'2026-12-01','2027-01-10','2027-01-14',1000000) RETURNING id",
  [code, sales.id, sent ? ops.id : null, sent ? "IN_PROGRESS" : "NOT_SENT"]))[0].id;
const notes = async (id: string) => (await q<{ text: string }>("SELECT text FROM app.notification WHERE booking_id = $1 AND user_id = $2", [id, ops.id])).map((x) => x.text).join("\n");

beforeAll(async () => {
  const us = (await db()).users.filter((u) => u.active);
  sales = us.find((u) => u.role === "SALES")!;
  ops = us.find((u) => u.role === "OPERATOR" && u.teams?.includes("OPS"))!;
});

describe("nhắc sinh nhật", () => {
  it("lưu hộ chiếu → điều hành được báo; chỉ người điều hành tour đánh dấu xong", async () => {
    const id = await mk("100127-S5-LEEA-5D-4P", true);
    await actAs(sales.id, () => savePassports(id, [{ name: "ANN LEE", dob: "1980-01-12", passportNo: "N1111111" }, { name: "BO KIM", dob: "1980-05-05", passportNo: "N2222222" }]));
    expect(await notes(id)).toContain("Sinh nhật trong tour: 12/01 ANN LEE (47 tuổi)");
    expect(await notes(id)).not.toContain("BO KIM (");
    const ann = (await db()).travellers.find((t) => t.bookingId === id && t.name === "ANN LEE")!;
    expect((await actAs(sales.id, () => setBirthdayDone(id, ann.id, "2027-01-12"))).error).toBeTruthy();
    expect((await actAs(ops.id, () => setBirthdayDone(id, ann.id, "2027-01-13"))).error).toBeTruthy();
    expect(await actAs(ops.id, () => setBirthdayDone(id, ann.id, "2027-01-12"))).toEqual({ ok: true });
    expect((await db()).travellers.find((t) => t.id === ann.id)?.birthdayDone).toBe("2027-01-12");
    expect(await actAs(ops.id, () => setBirthdayDone(id, ann.id, null))).toEqual({ ok: true });
    expect((await db()).travellers.find((t) => t.id === ann.id)?.birthdayDone).toBeUndefined();
  });
  it("tour chưa gửi điều hành: chưa báo, báo lúc gửi", async () => {
    const id = await mk("100127-S5-LEEB-5D-4P", false);
    await actAs(sales.id, () => savePassports(id, [{ name: "ANN LEE", dob: "1980-01-12", passportNo: "N1111111" }]));
    expect(await notes(id)).toBe("");
    const r = await actAs(sales.id, () => sendToOps(id, ops.id));
    expect(r.error).toBeUndefined();
    expect(await notes(id)).toContain("12/01 ANN LEE (47 tuổi)");
  });
});
