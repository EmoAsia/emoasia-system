import type { ProductCategory, Unit } from "../domain/catalog";
import { insertMany, insertRow } from "./rows";
import type { Query } from "./sql";

type Prod = (name: string) => { id: string; category: ProductCategory; unit: Unit; name: string } | undefined;

/** Tour mẫu GIẢ cho demo (nội dung hư cấu): 1 tour nhiều ngày + 2 tour ngày để chèn vào báo giá */
export async function seedTours(q: Query, prod: Prod) {
  const line = (name: string, dayNo: number | null, sort: number, extra: { times?: number } = {}) => {
    const p = prod(name);
    return p ? { dayNo, sort, productId: p.id, category: p.category, name: p.name, unit: p.unit, unitCost: 0, quantity: null, times: extra.times ?? null } : undefined;
  };
  const tours: { tour: Record<string, unknown>; days: Record<string, unknown>[]; lines: (Record<string, unknown> | undefined)[]; blocks: Record<string, unknown>[] }[] = [
    {
      tour: { code: "DEMO-NORTH-4D", name: "Northern Highlights 4D3N", durationDays: 4, regions: ["NORTH"], introEn: "Four easy-paced days through Hanoi, Ninh Binh and Ha Long Bay.", active: true },
      days: [
        { dayNo: 1, title: "Hanoi Arrival", meals: "D", overnight: "Hanoi", route: "Airport → Hanoi Old Quarter", descriptionEn: "Arrive in Hanoi, meet your guide and transfer to the hotel. Evening at leisure in the Old Quarter." },
        { dayNo: 2, title: "Ninh Binh Day Trip", meals: "B/L", overnight: "Hanoi", route: "Hanoi → Ninh Binh → Hanoi", descriptionEn: "Full-day small-group tour to Hoa Lu and Tam Coc by rowing boat." },
        { dayNo: 3, title: "Ha Long Bay Cruise", meals: "B/L", overnight: "Hanoi", route: "Hanoi → Ha Long → Hanoi", descriptionEn: "Day cruise on Ha Long Bay with seafood lunch and kayaking." },
        { dayNo: 4, title: "Hanoi Departure", meals: "B", route: "Hanoi → Airport", descriptionEn: "Free time until your transfer to the airport." },
      ],
      lines: [
        line("Đón/tiễn sân bay Nội Bài", 1, 0),
        line("Tour ghép Ninh Bình 1 ngày", 2, 1),
        line("Tour ghép Hạ Long 1 ngày (tàu)", 3, 2),
        line("Đón/tiễn sân bay Nội Bài", 4, 3),
        line("Nước uống trên xe", null, 4),
      ],
      blocks: [
        { kind: "INCLUDED", title: "Included", bodyEn: "Private airport transfers\nSmall-group day tours with lunch\nDrinking water", sort: 0 },
        { kind: "EXCLUDED", title: "Not included", bodyEn: "International flights\nPersonal expenses", sort: 1 },
      ],
    },
    {
      tour: { code: "DEMO-HN-CITY", name: "Hanoi City Tour (full day)", durationDays: 1, regions: ["NORTH"], active: true },
      days: [{ dayNo: 1, title: "Hanoi City Tour", meals: "L", route: "Hanoi", descriptionEn: "Ho Chi Minh Mausoleum, Temple of Literature and the Old Quarter with a local guide." }],
      lines: [line("Hà Nội city tour cả ngày", 1, 0), line("Guide tiếng Anh cả ngày", 1, 1), line("Bữa trưa nhà hàng địa phương", 1, 2)],
      blocks: [],
    },
    {
      tour: { code: "DEMO-HOIAN-WALK", name: "Hoi An walking tour (half day)", durationDays: 0.5, regions: ["CENTRAL"], active: true },
      days: [{ dayNo: 1, title: "Hoi An Ancient Town", route: "Hoi An", descriptionEn: "Stroll the lantern-lit streets, Japanese Covered Bridge and old merchant houses." }],
      lines: [line("Vé tham quan phố cổ Hội An", 1, 0)],
      blocks: [],
    },
  ];
  for (const t of tours) {
    const id = await insertRow(q, "tour_product", t.tour);
    await insertMany(q, "tour_product_day", t.days.map((d) => ({ ...d, tourProductId: id })));
    await insertMany(q, "tour_product_line", t.lines.filter((l): l is Record<string, unknown> => !!l).map((l) => ({ ...l, tourProductId: id })));
    await insertMany(q, "tour_product_block", t.blocks.map((b) => ({ ...b, tourProductId: id })));
  }
}
