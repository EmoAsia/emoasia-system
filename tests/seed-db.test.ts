import { beforeAll, describe, expect, it, vi } from "vitest";

/** Dữ liệu mẫu sau khi nạp vào DB: đủ ca của các tính năng 12/2026, số liệu khớp nhau */
vi.mock("server-only", () => ({}));
vi.setConfig({ testTimeout: 60_000 });
import { catalogData } from "@/lib/data/repo";
import { seedDatabase } from "@/lib/data/seed-db";
import { sql } from "@/lib/data/sql";
import { catalogCostInfo, effectivePrice, hasPriceClash } from "@/lib/domain/catalog";
import { todayISO } from "@/lib/domain/dates";
import { dbq } from "./db-quotes";

const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const n = async (t: string) => Number((await q<{ n: string }>(`SELECT count(*) AS n FROM ${t}`))[0].n);
beforeAll(async () => { await sql(); }, 120_000);

describe("dữ liệu mẫu trong DB", () => {
  it("xe: mọi dịch vụ xe đang dùng đi theo tuyến, có giá chuẩn (trừ loại xe chưa ghi giá ở tuyến giá trọn); có giá nhà xe và phụ phí", async () => {
    expect(await n("app.product WHERE category = 'TRANSPORT' AND active AND transport_route_id IS NULL AND transport_fee IS NULL")).toBe(0);
    expect(await n("app.product p WHERE p.transport_route_id IS NOT NULL AND p.active AND NOT EXISTS (SELECT 1 FROM app.product_price x WHERE x.product_id = p.id AND x.supplier_id IS NULL) AND NOT EXISTS (SELECT 1 FROM app.transport_std_price x WHERE x.route_id = p.transport_route_id AND x.price IS NOT NULL)")).toBe(0);
    // Tuyến giá trọn: loại xe chưa ghi giá để trống, không lấy km × đơn giá nhà xe (xe 29 chỗ rẻ hơn xe 16 chỗ)
    expect(await n(`app.product_price a JOIN app.product p ON p.id = a.product_id JOIN app.product q ON q.transport_route_id = p.transport_route_id AND q.vehicle_seats < p.vehicle_seats AND q.active
      JOIN app.product_price b ON b.product_id = q.id AND b.supplier_id IS NULL WHERE p.active AND a.supplier_id IS NULL AND a.cost < b.cost`)).toBe(0);
    expect(await n("app.product_price WHERE tariff_id IS NOT NULL AND supplier_id IS NOT NULL")).toBeGreaterThan(10);
    expect(await n("app.product WHERE transport_fee IS NOT NULL AND active")).toBeGreaterThan(2);
  });

  it("định mức giữ đúng giá của dịch vụ xe trong seed", async () => {
    expect((await q<{ cost: string }>("SELECT x.cost FROM app.product p JOIN app.product_price x ON x.product_id = p.id AND x.std_auto WHERE p.name = 'Hà Nội – Sapa 1 chiều' AND p.vehicle = '16 chỗ'")).map((x) => Number(x.cost))).toEqual([3_200_000]);
  });

  it("danh mục có đủ ca khó: giá cũ, trùng giá, cabin theo giá / cabin, giá USD, nhiều nơi cùng có phòng Deluxe", async () => {
    const c = await catalogData(), today = todayISO();
    const of = (name: string) => { const p = c.products.find((x) => x.name === name)!; return { p, ps: c.productPrices.filter((x) => x.productId === p.id) }; };
    const old = of("Phố Cổ Boutique – Family Suite");
    expect(effectivePrice(old.ps, old.p.unit, today)?.oldYear).toBe(Number(today.slice(0, 4)) - 1);
    expect(hasPriceClash(of("Du thuyền Hải Âu – 2N1Đ – Suite Balcony").ps, today)).toBe(true);
    expect(of("Du thuyền Hải Âu – 3N2Đ – Deluxe Double").p.perPax).toBe(2);
    expect(of("Bến Thuyền Saigon Hotel – Deluxe").ps[0].currency).toBe("USD");
    expect(new Set(c.products.filter((p) => p.category === "HOTEL" && p.optionLabel === "Deluxe").map((p) => p.supplierId)).size).toBeGreaterThan(2);
  });

  it("báo giá nháp: giá đúng bằng giá danh mục đang tính, có dòng dùng giá cũ", async () => {
    const d = await dbq(), c = await catalogData();
    const drafts = d.quotes.filter((x) => x.status === "DRAFT" && x.startDate);
    expect(drafts.length).toBeGreaterThan(0);
    const olds: number[] = [];
    for (const qt of drafts) for (const l of d.quoteLines.filter((x) => x.quoteId === qt.id && x.productId)) {
      const p = c.products.find((x) => x.id === l.productId)!;
      const date = new Date(Date.parse(qt.startDate!) + Math.max(0, (l.dayNo ?? 1) - 1) * 864e5).toISOString().slice(0, 10);
      const info = catalogCostInfo(c.productPrices.filter((x) => x.productId === p.id), p.unit, date, { usdRate: qt.usdRate, pax: qt.adults + qt.children, nights: l.times });
      expect(info?.cost, `${qt.title} · ${l.name}`).toBe(l.unitCost);
      if (info?.oldYear) olds.push(info.oldYear);
    }
    expect(olds.length).toBeGreaterThan(0);
  });

  it("thêm khách sau khi gửi điều hành: bản đã gửi và chương trình chính còn số khách cũ", async () => {
    const [x] = await q<{ now: number; sent: number; main: number }>("SELECT b.adults AS now, v.adults AS sent, m.adults AS main FROM app.booking b JOIN app.booking_form_version v ON v.booking_id = b.id JOIN app.quote m ON m.id = b.accepted_quote_id WHERE b.customer_name = 'Mr. David Cohen'");
    expect(x).toEqual({ now: 5, sent: 4, main: 4 });
  });

  it("điều hành: Booking form v2 sinh dòng cần đổi, cần huỷ, dòng mới; có khách tự đặt và guide nhận tiền", async () => {
    const rows = await q<{ pending_action: string | null; description: string }>("SELECT o.pending_action, o.description FROM app.ops_service o JOIN app.booking b ON b.id = o.booking_id WHERE b.customer_name = 'Mr. Pieter de Vries'");
    expect(rows.filter((r) => r.pending_action === "CHANGE").map((r) => r.description)).toEqual(["Du thuyền Ngọc Trai 2N1Đ – Cabin Deluxe"]);
    expect(rows.filter((r) => r.pending_action === "CANCEL")).toHaveLength(1);
    expect(rows.some((r) => r.description === "Bữa tối kỷ niệm ngày cưới")).toBe(true);
    expect(await n("app.ops_service WHERE self_booked AND unit_price = 0")).toBeGreaterThan(0);
    expect(await n("app.ops_service WHERE resource_id IS NOT NULL")).toBeGreaterThan(0);
  });

  it("tiền: đề nghị ở cả 4 trạng thái, tổng dòng = đề nghị; không trả NCC quá số phải trả", async () => {
    expect((await q<{ status: string }>("SELECT DISTINCT status FROM app.payment_request ORDER BY 1")).map((x) => x.status)).toEqual(["ORDERED", "PAID", "PENDING", "REJECTED"]);
    expect(await n("app.payment_request r WHERE r.amount <> (SELECT sum(amount) FROM app.payment_request_line l WHERE l.request_id = r.id)")).toBe(0);
    expect(await n("app.fin_txn WHERE flag_note IS NOT NULL AND needs_confirm")).toBe(1);
    expect(await n("app.fin_txn WHERE voided_at IS NOT NULL")).toBe(1);
    const over = await q<{ description: string }>(`SELECT o.description FROM app.ops_service o JOIN app.fin_txn t ON t.ops_service_id = o.id AND t.voided_at IS NULL AND t.kind IN ('SUPPLIER_PAY', 'GUIDE_SPEND')
      GROUP BY o.id, o.description, o.unit_price, o.quantity HAVING sum(t.amount) > o.unit_price * o.quantity + 1`);
    expect(over).toEqual([]);
  });

  it("tiền ra: guide chưa quyết toán (có thu hộ), NCC phải hoàn, NCC có tiền trả trước, đề nghị hoàn tiền khách", async () => {
    expect(await n("app.fin_txn WHERE kind = 'CUSTOMER_IN' AND resource_id IS NOT NULL")).toBeGreaterThan(0);
    expect(await n("app.ops_service o WHERE o.status = 'CANCELLED' AND EXISTS (SELECT 1 FROM app.fin_txn t WHERE t.ops_service_id = o.id AND t.kind = 'SUPPLIER_PAY')")).toBe(1);
    expect(await n("app.fin_account WHERE kind = 'PREPAID' AND supplier_id IS NOT NULL")).toBe(1);
    expect(await n("app.payment_request WHERE kind = 'REFUND' AND status = 'PENDING'")).toBe(1);
  });

  it("nạp lại dữ liệu mẫu: không lỗi, không nhân đôi", async () => {
    const tables = ["product", "product_price", "transport_route", "transport_tariff", "booking", "fin_txn", "payment_request", "email_log", "app_user", "toll_segment", "work_task"];
    const count = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, await n(`app.${t}`)])));
    const before = await count();
    expect(await seedDatabase(await sql(), { force: true })).toBe(true);
    expect(await count()).toEqual(before);
  });
});
