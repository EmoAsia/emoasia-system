import { priceFor, type Product } from "../domain/catalog";
import { addDays } from "../domain/dates";
import { defaultMargins, defaultQuantity, quoteTotals, type Quote, type QuoteDay, type QuoteLine } from "../domain/quote";
import type { DB } from "./seed";

/** Lịch trình mẫu 4N Hà Nội – Ninh Bình – Lan Hạ: ngày + dòng dịch vụ lấy giá từ danh mục */
export function demoItinerary(db: DB, start: string, pax: number) {
  const find = (name: string, vehicle?: string) => db.products.find((p) => p.name.startsWith(name) && (!vehicle || p.vehicle === vehicle));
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
  const DESC: Record<number, [string, string]> = {
    1: ["Airport → Hanoi · 45 min", "Welcome to Vietnam! Your guide meets you at the airport and takes you to your hotel in the Old Quarter.\nIn the late afternoon, stroll around Hoan Kiem Lake and the lively streets of the Old Quarter.\nTip: Vietnam drives on the right — look both ways and cross slowly and steadily."],
    2: ["Hanoi → Ninh Binh → Hanoi · 2h each way", "A full-day trip to Ninh Binh, known as the “Ha Long Bay on land”: the ancient capital of Hoa Lu and a peaceful rowing-boat ride through the rice fields and limestone caves of Tam Coc."],
    3: ["Hanoi → Lan Ha Bay · 2h30", "Drive to the coast and board your overnight cruise. Kayak among the limestone islands, swim from a quiet beach and enjoy sunset on the sundeck.\nTip: bring swimwear and a light jacket for the evening on deck."],
    4: ["Lan Ha Bay → Hanoi → Airport", "Tai chi on the sundeck at sunrise, brunch while cruising back, then transfer to Noi Bai airport for your onward flight."],
  };
  const days: QuoteDay[] = [1, 2, 3, 4].map((n) => ({
    dayNo: n, title: plan.find((x) => x[0] === n && x[1])?.[1], meals: n === 1 ? "D" : n === 3 ? "B/L/D" : "B/L",
    overnight: n === 3 ? "Lan Ha Bay (cruise)" : n === 4 ? undefined : "Hanoi", route: DESC[n][0], descriptionEn: DESC[n][1],
  }));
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
  return { head, days, lines };
}

/** Token link chương trình cho dữ liệu demo: 24 ký tự a-zA-Z2-9, cố định theo thứ tự */
const demoToken = (i: number) => (i === 0 ? "DemoTripLinkAbcdefgh2345" : `DemoTrip${"ABCDEFGHJKLMNPQRSTUVWXYZ"[i % 24]}${"abcdefghjkmnpqrs"[Math.floor(i / 24) % 16]}LinkAbcdefgh23`);

/**
 * Báo giá mẫu (dữ liệu giả): MỌI request đã báo giá / follow-up đều có báo giá trong app,
 * một số request "đã liên hệ" có báo giá nháp. Trộn đủ tình huống: RV1 → RV2, nháp, đã gửi,
 * khách đã mở link (số lần xem), khách chưa mở.
 */
export function seedQuotes(db: DB, id: (p: string) => string, today: string) {
  const sentTargets = db.requests.filter((r) => (r.status === "QUOTED" || r.status === "FOLLOW_UP") && r.salesId);
  const draftTargets = db.requests.filter((r) => r.status === "CONTACTED" && r.salesId).filter((_, i) => i % 2 === 0);
  let link = 0;
  const make = (r: (typeof db.requests)[number], i: number, draftOnly: boolean) => {
    const pax = Math.max(2, r.pax ?? 2);
    const start = r.travelStart ?? addDays(today, 40 + (i % 8) * 10);
    const { head, days, lines } = demoItinerary(db, start, pax);
    // Kịch bản theo vị trí: 0 = RV1 gửi + RV2 nháp · 1,3 = có link, khách đã xem · 2 = có link, khách chưa xem · 4 = gửi qua file (không link)
    const kind = draftOnly ? -1 : i % 5;
    const revs = kind === 0 || (kind === 3 && i % 2 === 1) ? 2 : 1;
    const sentBase = r.quoteSentAt ?? addDays(r.receivedAt, 1);
    for (let rv = 1; rv <= revs; rv++) {
      const qid = id("quo");
      const last = rv === revs;
      const draft = draftOnly || (kind === 0 && last && revs === 2);
      const ls = rv === 2 ? lines.filter((l) => !l.name.startsWith("Tour ghép")) : lines;
      const t = quoteTotals(head, ls);
      const sentDay = addDays(sentBase, (rv - 1) * 3);
      const created = `${draft ? addDays(r.receivedAt, 1) : sentDay}T03:00:00.000Z`;
      const hasLink = !draft && last && (kind === 1 || kind === 2 || kind === 3);
      const seen = hasLink && kind !== 2;
      const views = seen ? 1 + ((i * 7) % 6) : 0;
      const q: Quote = {
        id: qid, requestId: r.id, revision: rv, status: draft ? "DRAFT" : "SENT", title: "4D Hanoi – Ninh Binh – Lan Ha Bay",
        startDate: start, ...head, totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd,
        sentAt: draft ? undefined : created, createdById: r.salesId, createdAt: created, updatedAt: created,
        introEn: "Thank you for choosing EmoAsia Travel. Here is a tailor-made itinerary for your trip — we are happy to adjust anything you like.",
        // Link mẫu cố định cho bản demo (chỉ dữ liệu giả)
        shareToken: hasLink ? demoToken(link++) : undefined,
        ...(seen ? { viewCount: views, firstViewedAt: `${addDays(sentDay, 0)}T09:12:00.000Z`, lastViewedAt: `${addDays(today, -((i % 4) + 1))}T13:40:00.000Z` } : {}),
        validUntil: addDays(today, 14),
      };
      db.quotes.push(q);
      db.quoteDays.push(...days.map((d) => ({ ...d, id: id("qd"), quoteId: qid })));
      db.quoteLines.push(...ls.map((l) => ({ ...l, id: id("ql"), quoteId: qid })));
    }
  };
  sentTargets.forEach((r, i) => make(r, i, false));
  draftTargets.forEach((r, i) => make(r, i, true));
}
