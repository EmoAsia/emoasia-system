import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

/** Xuất danh sách đoàn ra Excel: đúng cột, ngày thật, số hộ chiếu giữ số 0 đầu, đúng quyền, có nhật ký */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { GET } from "@/app/api/bookings/[id]/travellers/route";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { GROUP_LIST_DEFAULT, groupListCols, groupListFile } from "@/lib/domain/ops-docs";
import type { User } from "@/lib/domain/types";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 30_000 });
const q = async <S = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<S>(t, p);
let sales: User, other: User, id = "";
const get = (u: User, cols = "") => actAs(u.id, () => GET(new NextRequest(`http://x/${cols && `?cols=${cols}`}`), { params: Promise.resolve({ id }) }));

beforeAll(async () => {
  [sales, other] = (await db()).users.filter((u) => u.active && u.role === "SALES");
  id = (await q<{ id: string }>("INSERT INTO app.booking (code, customer_name, sales_id, adults, closed_at, start_date, end_date, land_tour_vn) VALUES ('010127-S5-ERIKA-5D-2P','Erika',$1,2,'2026-12-01','2027-01-01','2027-01-05',1000000) RETURNING id", [sales.id]))[0].id;
  await q("INSERT INTO app.traveller (booking_id, name, sex, dob, passport_no, passport_issued, passport_expiry, nationality, room) VALUES ($1,'ERIKSSON ANNA','F','1974-08-12','001234567','2020-04-16','2030-04-15','Australia','R1 DBL')", [id]);
});

describe("xuất danh sách đoàn", () => {
  it("file Excel đúng cột, đúng kiểu dữ liệu", async () => {
    const res = await get(sales);
    expect(res.headers.get("content-disposition")).toContain('filename="danh-sach-doan-010127-S5-ERIKA-5D-2P.xlsx"');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0], row = (n: number) => (ws.getRow(n).values as unknown[]).slice(1);
    expect([row(1)[0], row(2)[0]]).toEqual(["DANH SÁCH ĐOÀN", "CODE: 010127-S5-ERIKA-5D-2P"]);
    expect(row(4)).toEqual(["STT", "Họ và tên", "Giới tính", "Ngày sinh", "Quốc tịch", "Hộ chiếu", "Ngày cấp", "Ngày hết hạn", "Ghi chú"]);
    expect(row(5).slice(0, 8)).toEqual([1, "ERIKSSON ANNA", "Nữ", new Date("1974-08-12T00:00:00Z"), "Australia", "001234567", new Date("2020-04-16T00:00:00Z"), new Date("2030-04-15T00:00:00Z")]);
    expect(ws.getCell("D5").numFmt).toBe("dd/mm/yyyy");
    expect(await q("SELECT 1 FROM app.audit_log WHERE entity = 'export' AND action = 'travellers' AND entity_id = $1", [id])).toHaveLength(1);
  });
  it("chọn cột: đúng cột đã chọn theo thứ tự chuẩn, họ tên luôn có, cột lạ bỏ qua", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await (await get(sales, "room,passport,khac")).arrayBuffer());
    const ws = wb.worksheets[0];
    expect([4, 5].map((n) => (ws.getRow(n).values as unknown[]).slice(1))).toEqual([["Họ và tên", "Hộ chiếu", "Phòng"], ["ERIKSSON ANNA", "001234567", "R1 DBL"]]);
    expect(groupListCols(["khac"]).map((c) => c.id)).toEqual(GROUP_LIST_DEFAULT);
    expect(GROUP_LIST_DEFAULT).not.toContain("room");
  });
  it("sales khác không tải được", async () => {
    expect((await get(other)).status).toBe(403);
  });
  it("tên file bỏ dấu và ký tự lạ", () => {
    expect(groupListFile(' 01/02 ĐOÀN "A" ')).toBe("danh-sach-doan-01-02-DOAN-A");
  });
});
