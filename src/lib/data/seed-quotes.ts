import { priceFor, type Product } from "../domain/catalog";
import { addDays } from "../domain/dates";
import { defaultMargins, defaultQuantity, quoteTotals, type Quote, type QuoteDay, type QuoteLine } from "../domain/quote";
import type { DB } from "./seed";

/** Báo giá mẫu cho vài request đang báo giá (dữ liệu giả) */
export function seedQuotes(db: DB, id: (p: string) => string, today: string) {
  const find = (name: string, vehicle?: string) => db.products.find((p) => p.name.startsWith(name) && (!vehicle || p.vehicle === vehicle));
  const targets = db.requests.filter((r) => (r.status === "QUOTED" || r.status === "FOLLOW_UP") && r.salesId).slice(0, 4);
  targets.forEach((r, i) => {
    const pax = Math.max(2, r.pax ?? 2);
    const start = r.travelStart ?? addDays(today, 40 + i * 10);
    const rooms = Math.ceil(pax / 2);
    const plan: [number, string, Product | undefined, number?][] = [
      [1, "Hanoi Arrival – Old Quarter", find("Đón/tiễn sân bay Nội Bài", pax > 6 ? "16 chỗ" : "7 chỗ")],
      [1, "", find("Khách sạn Hoa Sen Hà Nội"), 2],
      [2, "Hanoi – Ninh Binh day trip", find("Tour ghép Ninh Bình")],
      [3, "Hanoi – Lan Ha Bay overnight cruise", find("Hà Nội – Hạ Long 1 chiều")],
      [3, "", find("Du thuyền Ngọc Trai")],
      [4, "Cruise – Hanoi – Departure", find("Đón/tiễn sân bay Nội Bài", pax > 6 ? "16 chỗ" : "7 chỗ")],
      [2, "", find("Guide tiếng Anh cả ngày")],
      [0, "", find("Nước uống trên xe"), 4],
    ];
    const head = { adults: pax, children: 0, rooms, ...defaultMargins(pax, db.settings), usdRate: db.settings.usdRate };
    const days: QuoteDay[] = [1, 2, 3, 4].map((n) => ({ dayNo: n, title: plan.find((x) => x[0] === n && x[1])?.[1], meals: n === 1 ? "D" : n === 3 ? "B/L/D" : "B/L", overnight: n === 3 ? "Du thuyền vịnh Lan Hạ" : n === 4 ? undefined : "Hà Nội" }));
    const lines: QuoteLine[] = plan
      .filter((x) => x[2])
      .map(([day, , p, times], k) => {
        const prod = p!;
        const date = addDays(start, Math.max(0, day - 1));
        const pr = priceFor(db.productPrices.filter((x) => x.productId === prod.id), prod.unit, date, pax);
        return {
          dayNo: day || null, sort: k, productId: prod.id, category: prod.category, name: prod.vehicle ? `${prod.name} · ${prod.vehicle}` : prod.name,
          unit: prod.unit, unitCost: pr?.cost ?? 0, quantity: defaultQuantity(prod.unit, head), times: times ?? 1,
        };
      });
    const revs = i === 0 ? 2 : 1;
    for (let rv = 1; rv <= revs; rv++) {
      const qid = id("quo");
      const ls = rv === 2 ? lines.filter((l) => !l.name.startsWith("Tour ghép")) : lines;
      const t = quoteTotals(head, ls);
      const created = `${addDays(r.receivedAt, rv)}T03:00:00.000Z`;
      const q: Quote = {
        id: qid, requestId: r.id, revision: rv, status: rv === revs && revs === 2 ? "DRAFT" : "SENT", title: "4D Hanoi – Ninh Binh – Lan Ha Bay",
        startDate: start, ...head, totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd,
        sentAt: rv === revs && revs === 2 ? undefined : created, createdById: r.salesId, createdAt: created, updatedAt: created,
      };
      db.quotes.push(q);
      db.quoteDays.push(...days.map((d) => ({ ...d, id: id("qd"), quoteId: qid })));
      db.quoteLines.push(...ls.map((l) => ({ ...l, id: id("ql"), quoteId: qid })));
    }
  });
}
