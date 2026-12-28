import { catalogCost, type Product } from "../domain/catalog";
import { addDays } from "../domain/dates";
import { bedGuests, defaultMargins, defaultQuantity, type PayingQuote, type QuoteDay, type QuoteLine } from "../domain/quote";
import { costRooms, defaultRooms } from "../domain/quote-auto";
import type { DB } from "./seed";

/** Lịch trình mẫu 4N Hà Nội – Ninh Bình – Lan Hạ: ngày + dòng dịch vụ lấy giá từ danh mục */
export function demoItinerary(db: DB, start: string, guests: number | PayingQuote) {
  const find = (name: string, vehicle?: string) => db.products.find((p) => p.name.startsWith(name) && (!vehicle || p.vehicle === vehicle));
  const party = typeof guests === "number" ? { adults: guests, children: 0 } : guests;
  const pax = party.adults + party.children, rooms = defaultRooms(party);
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
  const head = { ...party, rooms, ...defaultMargins(pax, db.settings), usdRate: db.settings.usdRate };
  const DESC: Record<number, string> = {
    1: "Welcome to Vietnam! Your guide meets you at the airport and takes you to your hotel in the Old Quarter.\nIn the late afternoon, stroll around Hoan Kiem Lake and the lively streets of the Old Quarter.\nTip: Vietnam drives on the right — look both ways and cross slowly and steadily.",
    2: "A full-day trip to Ninh Binh, known as the “Ha Long Bay on land”: the ancient capital of Hoa Lu and a peaceful rowing-boat ride through the rice fields and limestone caves of Tam Coc.",
    3: "Drive to the coast and board your overnight cruise. Kayak among the limestone islands, swim from a quiet beach and enjoy sunset on the sundeck.\nTip: bring swimwear and a light jacket for the evening on deck.",
    4: "Tai chi on the sundeck at sunrise, brunch while cruising back, then transfer to Noi Bai airport for your onward flight.",
  };
  const days: QuoteDay[] = [1, 2, 3, 4].map((n) => ({
    dayNo: n, title: plan.find((x) => x[0] === n && x[1])?.[1], meals: n === 1 ? "D" : n === 3 ? "B/L/D" : "B/L",
    overnight: n === 3 ? "Lan Ha Bay (cruise)" : n === 4 ? undefined : "Hanoi", descriptionEn: DESC[n],
  }));
  const lines: QuoteLine[] = plan
    .filter((x) => x[2])
    .map(([day, , p, times], k) => {
      const prod = p!;
      const date = addDays(start, Math.max(0, day - 1));
      const cost = catalogCost(db.productPrices.filter((x) => x.productId === prod.id), prod.unit, date, { usdRate: head.usdRate, pax, nights: times ?? 1 });
      return {
        dayNo: day || null, sort: k, productId: prod.id, category: prod.category, name: prod.vehicle ? `${prod.name} · ${prod.vehicle}` : prod.name,
        unit: prod.unit, unitCost: cost ?? 0, quantity: prod.category === "WATER" ? pax : prod.unit === "ROOM_NIGHT" ? costRooms(bedGuests(party), rooms) : defaultQuantity(prod.unit, head), times: times ?? 1,
      };
    });
  return { head, days, lines };
}
