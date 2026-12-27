import { beforeAll, describe, expect, it, vi } from "vitest";

/** Báo cáo trên dữ liệu mẫu: Dashboard, Tổng quan, Hoa hồng & KPI, Lãi tour, Báo cáo tháng ra cùng một số; sales chỉ thấy hoa hồng của mình */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, actingUserId: () => undefined }));
vi.setConfig({ testTimeout: 60_000 });
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { commissionReport } from "@/app/(app)/reports/commission/_lib/data";
import { tourRows } from "@/app/(app)/finance/_lib/tour-rows";
import { GET } from "@/app/api/reports/commission/route";
import { allBookingViews, db } from "@/lib/data/repo";
import { kpiRevenue, visibleCommission } from "@/lib/domain/commission";
import { bySales, salesFigures } from "@/lib/domain/dashboard";
import { todayISO } from "@/lib/domain/dates";
import { cashOnHand, fundBalances, isPrepaid } from "@/lib/domain/finance/txn";
import { monthFigures, monthRows, requestFunnel, sourceRows } from "@/lib/domain/overview";
import { figurePeriod, tourFigures } from "@/lib/domain/tour-figures";
import { isSale } from "@/lib/domain/booking-state";
import { inTourReport } from "@/lib/domain/finance/reports";
import { shiftMonth } from "@/lib/domain/period";
import { markCancelled } from "@/lib/domain/request-list";
import type { User } from "@/lib/domain/types";

const D = todayISO(), M0 = D.slice(0, 7), MONTHS = Array.from({ length: 9 }, (_, i) => shiftMonth(M0, i - 5));
let U: Record<"boss" | "sales" | "opsMgr" | "acc", User>;
const sum = <T,>(xs: T[], n: (x: T) => number | null | undefined) => xs.reduce((t, x) => t + (n(x) ?? 0), 0);

beforeAll(async () => {
  const { users } = await db();
  const by = (role: string) => users.find((u) => u.role === role && u.active)!;
  // Sales có booking mình là sales hỗ trợ: ca dễ lộ hoa hồng của sales chính
  const support = (await allBookingViews(D)).find((v) => v.booking.supportSalesId && v.commission.state !== "NONE" && users.find((u) => u.id === v.booking.supportSalesId)?.role === "SALES")!;
  U = { boss: by("MANAGER"), sales: users.find((u) => u.id === support.booking.supportSalesId)!, opsMgr: by("OPS_MANAGER"), acc: by("ACCOUNTANT") };
}, 120_000);

describe("số khớp giữa các màn", () => {
  it("tour về trong tháng: bộ số Tổng quan = bảng 12 tháng; lãi = Lãi tour bỏ phí huỷ và booking chưa có chi phí", async () => {
    const views = await allBookingViews(D), rows = monthRows(views, D), noCost = new Set(views.filter((v) => v.commission.noCost).map((v) => v.booking.id));
    expect(rows.some((r) => r.noCost.n) && rows.some((r) => r.profit)).toBe(true);
    for (const m of MONTHS) {
      const f = tourFigures(views, { range: figurePeriod("m", m).range, by: "endDate" }, D), r = rows.find((x) => x.month === m)!;
      expect([r.tours, r.pax, r.noCost.n], m).toEqual([f.bookings, f.pax, f.noCost.n]);
      expect(r.revenue, m).toBeCloseTo(f.revenue, 2);
      expect(r.profit ?? 0, m).toBeCloseTo(f.gross, 2);
      const tours = (await tourRows(U.boss, D, { m })).rows.filter((t) => t.booking.status !== "CANCELLED" && !noCost.has(t.booking.id));
      const unsent = views.filter((v) => isSale(v.booking) && v.booking.endDate.startsWith(m) && !v.commission.noCost && !inTourReport(v.booking, v.finance, D));
      expect(f.gross, m).toBeCloseTo(sum(tours, (t) => t.profit) + sum(unsent, (v) => v.finance.profit), 2);
    }
  });

  it("bảng theo sales và theo nguồn cộng lại bằng số cả công ty, mọi tháng", async () => {
    const d = await db(), views = await allBookingViews(D), reqs = markCancelled(d.requests, d.bookings);
    for (const m of MONTHS) {
      const all = salesFigures(views, reqs, m, D), rows = bySales(views, reqs, m, D), src = sourceRows(reqs, m), f = requestFunnel(reqs, m);
      expect([sum(rows, (r) => r.received), sum(rows, (r) => r.closed)], m).toEqual([all.received, all.closed]);
      expect(sum(rows, (r) => r.revenue), m).toBeCloseTo(all.revenue, 2);
      expect([sum(src, (r) => r.received), sum(src, (r) => r.won), sum(src, (r) => r.junk)], m).toEqual([f.received, f.won, f.junk]);
      expect([all.received, all.won, all.winRate], m).toEqual([f.received, f.won, f.winRate]);
      expect(monthFigures(views, m).revenueClosed, m).toBeCloseTo(all.revenue, 2);
    }
  });

  it("hoa hồng và doanh thu KPI: Dashboard của sales = trang Hoa hồng của sales = dòng của họ ở trang quản lý", async () => {
    const d = await db(), views = await allBookingViews(D);
    for (const m of MONTHS) {
      const dash = sum(views.filter((v) => v.commission.month === m), (v) => visibleCommission(v.commission, U.sales.id, false)?.total);
      const mine = await commissionReport(U.sales, m), boss = await commissionReport(U.boss, m);
      expect(mine.sales.map((x) => x.s.id)).toEqual([U.sales.id]);
      expect(mine.sales[0].main + mine.sales[0].support, m).toBeCloseTo(dash, 2);
      expect(sum(mine.rows, (r) => r.seen.total), m).toBeCloseTo(dash, 2);
      expect(mine.sales[0].revenue).toBe(kpiRevenue(d.bookings, U.sales.id, m));
      const row = boss.sales.find((x) => x.s.id === U.sales.id);
      expect(row ? row.main + row.support : 0, m).toBeCloseTo(dash, 2);
      expect(sum(boss.sales, (x) => x.main + x.support), m).toBeCloseTo(sum(boss.rows, (r) => r.seen.total), 2);
    }
  });

  it("tiền đang có = tổng số dư quỹ đang dùng, không gồm trả trước ở NCC", async () => {
    const d = await db(), rate = d.settings.usdRate;
    const rows = fundBalances(d.finAccounts.filter((a) => a.active && !isPrepaid(a)), d.finTxns, rate);
    expect(cashOnHand(d.finAccounts, d.finTxns, rate).total).toBeCloseTo(sum(rows, (r) => (r.account.currency === "USD" ? r.balance * rate : r.balance)), 2);
  });
});

describe("quyền xem hoa hồng", () => {
  it("sales hỗ trợ chỉ thấy phần của mình; không có phần nào thì không thấy booking đó", async () => {
    const v = (await allBookingViews(D)).find((x) => x.booking.supportSalesId === U.sales.id && x.commission.state !== "NONE" && x.booking.salesId !== U.sales.id)!;
    const { rows } = await commissionReport(U.sales, v.commission.month);
    const r = rows.find((x) => x.b.id === v.booking.id)!;
    expect([r.seen.main, r.seen.support]).toEqual([undefined, v.commission.support!.amount]);
    expect(rows.every((x) => x.b.salesId === U.sales.id || x.b.supportSalesId === U.sales.id)).toBe(true);
    expect(visibleCommission(v.commission, U.opsMgr.id, false)).toBeUndefined();
  });

  it("file Excel: đúng quyền, đúng số trên màn, nhãn tiếng Việt", async () => {
    const get = async (u: User | null, m: string) => { S.user = u; return GET(new NextRequest(`http://x/api/reports/commission?m=${m}`)); };
    for (const u of [null, U.opsMgr]) expect((await get(u, M0)).status).toBe(403);
    const month = MONTHS.find((m) => m > shiftMonth(M0, -3))!;
    for (const u of [U.sales, U.boss]) for (const m of [month, M0]) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await (await get(u, m)).arrayBuffer());
      const { rows, sales } = await commissionReport(u, m), detail = wb.getWorksheet("Chi tiết")!, list = wb.getWorksheet("Theo sales")!;
      expect([list.rowCount, detail.rowCount]).toEqual([sales.length ? sales.length + 2 : 1, rows.length ? rows.length + 2 : 1]);
      if (rows.length) {
        expect(detail.getCell(2, 4).value).toBeInstanceOf(Date);
        expect(String(detail.getCell(2, 14).value)).not.toMatch(/[A-Z_]{5,}/);
        expect((detail.getCell(rows.length + 2, 11).value as { result: number }).result).toBe(sum(rows, (r) => (r.seen.main === undefined ? 0 : Math.round(r.seen.main))));
      }
    }
  });

  it("quản lý: người không có số không hiện, nhiều tiền đứng trước; người xem không tự chèn mình vào", async () => {
    for (const m of MONTHS) {
      const { sales } = await commissionReport(U.acc, m), money = sales.map((x) => x.main + x.support + (x.bonus ?? 0));
      expect(sales.some((x) => x.s.id === U.acc.id), m).toBe(false);
      expect(sales.every((x) => x.revenue || x.main || x.support || x.pending || x.paid), m).toBe(true);
      expect(money, m).toEqual([...money].sort((a, b) => b - a));
    }
  });
});
