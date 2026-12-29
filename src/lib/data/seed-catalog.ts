import { suggestProductCode, suggestServiceCode, type DayType, type Product, type ProductCategory, type ProductPrice, type Region, type Season, type Supplier, type SupplierProduct, type Unit } from "../domain/catalog";
import { addDays } from "../domain/dates";
import { tetDay } from "../domain/tet";

/** Danh mục GIẢ cho demo: tên nhà cung cấp / sản phẩm là hư cấu */
type Def = [ProductCategory, Region, string, Unit, number, { vehicle?: string; km?: number; rule?: string; desc?: string; peak?: number; tet?: number; weekend?: number; small?: number; perPax?: number; hidden?: boolean; default?: boolean;
  /** Năm có giá, so với năm nay (mặc định [-1, 1]) — [-1, 0] = chưa có giá năm sau, [-1, -1] = đã hết giá */
  span?: [number, number]; usd?: boolean; note?: string;
  /** Dòng giá thứ hai cùng kỳ, khác tiền (nhập trùng, cần rà) */
  clash?: number;
  /** Giá NCC báo chưa gồm VAT */
  noVat?: boolean }?];

const SUPPLIERS: Omit<Supplier, "id">[] = [
  { code: "TRN-HANOI-MINHPHAT", types: ["TRANSPORT"], paymentMethod: "MONTHLY", paymentDays: 10, name: "Xe Minh Phát", category: "TRANSPORT", region: "NORTH", contactName: "Anh Tuấn", phone: "0900 000 123", paymentTerms: "Thanh toán sau tour 7 ngày", active: true },
  { code: "TRN-DA_NANG-SONGHAN", types: ["TRANSPORT"], paymentMethod: "PREPAY", depositPct: 30, name: "Vận tải Sông Hàn", category: "TRANSPORT", region: "CENTRAL", contactName: "Chị Lan", phone: "0900 000 456", paymentTerms: "Cọc 30% khi đặt", active: true },
  { code: "HTL-HANOI-HOASEN", types: ["HOTEL", "RESTAURANT"], paymentMethod: "AFTER_SERVICE", paymentDays: 15, depositPct: 30, cancelPolicy: [{ under: 7, pct: 50 }, { under: 3, pct: 100 }], star: 4, address: "1 Phố Ví Dụ, Hoàn Kiếm", name: "Khách sạn Hoa Sen Hà Nội", category: "HOTEL", region: "NORTH", contactName: "Sales Desk", email: "sales@hoasen.example", paymentTerms: "Trả trước 3 ngày", active: true },
  { code: "HTL-SAPA-MAYNUI", types: ["HOTEL"], paymentMethod: "ON_SERVICE", star: 3, name: "Mây Núi Sapa Lodge", category: "HOTEL", region: "NORTH", phone: "0900 000 789", paymentTerms: "Trả khi check-in", active: true },
  { code: "CRU-LAN_HA-NGOCTRAI", types: ["CRUISE"], paymentMethod: "PREPAY", depositPct: 50, name: "Du thuyền Ngọc Trai", category: "CRUISE", region: "NORTH", email: "booking@ngoctrai.example", paymentTerms: "Cọc 50%, còn lại trước 7 ngày", active: true },
  { code: "HTL-HOI_AN-RIVERSIDE", types: ["HOTEL"], paymentMethod: "PREPAY", star: 4, name: "Hội An Riverside Retreat", category: "HOTEL", region: "CENTRAL", paymentTerms: "Trả trước 3 ngày", active: true },
  { code: "TRN-HANOI-BACHA", types: ["TRANSPORT"], paymentMethod: "AFTER_SERVICE", paymentDays: 7, name: "Xe Bắc Hà", category: "TRANSPORT", region: "NORTH", contactName: "Anh Dũng", phone: "0900 000 124", active: true },
  { code: "HTL-HANOI-PHOCO", types: ["HOTEL"], paymentMethod: "PREPAY", star: 3, name: "Phố Cổ Boutique", category: "HOTEL", region: "NORTH", email: "res@phoco.example", paymentTerms: "Trả trước 3 ngày", active: true },
  { code: "HTL-HO_CHI_MINH-BENTHUYEN", types: ["HOTEL"], paymentMethod: "PREPAY", star: 5, name: "Bến Thuyền Saigon Hotel", category: "HOTEL", region: "SOUTH", email: "sales@benthuyen.example", active: true },
  { code: "CRU-HA_LONG-HAIAU", types: ["CRUISE"], paymentMethod: "PREPAY", depositPct: 50, cancelPolicy: [{ under: 30, pct: 30 }, { under: 14, pct: 50 }, { under: 7, pct: 100 }], name: "Du thuyền Hải Âu", category: "CRUISE", region: "NORTH", email: "sales@haiau.example", paymentTerms: "Cọc 50%", active: true },
  { code: "CRU-HA_LONG-SAOBIEN", types: ["CRUISE"], paymentMethod: "PREPAY", depositPct: 50, name: "Du thuyền Sao Biển", category: "CRUISE", region: "NORTH", email: "sales@saobien.example", paymentTerms: "Cọc 50%", active: true },
  { code: "GDE-NORTH-TUDO", types: ["GUIDE"], paymentMethod: "ON_SERVICE", name: "Guide tự do", category: "GUIDE", note: "Danh sách guide cộng tác", active: true },
  { code: "ATT-ALL-TAICHO", types: ["ATTRACTION"], paymentMethod: "ON_SERVICE", name: "Vé thắng cảnh (mua tại chỗ)", category: "TICKET", active: true },
];

const PRODUCTS: Def[] = [
  ["TRANSPORT", "NORTH", "Đón sân bay Nội Bài", "VEHICLE_TRIP", 450_000, { vehicle: "7 chỗ", km: 30 }],
  ["TRANSPORT", "NORTH", "Đón sân bay Nội Bài", "VEHICLE_TRIP", 650_000, { vehicle: "16 chỗ", km: 30 }],
  ["TRANSPORT", "NORTH", "Tiễn sân bay Nội Bài", "VEHICLE_TRIP", 450_000, { vehicle: "7 chỗ", km: 30 }],
  ["TRANSPORT", "NORTH", "Tiễn sân bay Nội Bài", "VEHICLE_TRIP", 650_000, { vehicle: "16 chỗ", km: 30 }],
  ["TRANSPORT", "NORTH", "Hà Nội – Hạ Long 1 chiều", "VEHICLE_TRIP", 1_600_000, { vehicle: "7 chỗ", km: 170 }],
  ["TRANSPORT", "NORTH", "Hà Nội – Sapa 1 chiều", "VEHICLE_TRIP", 3_200_000, { vehicle: "16 chỗ", km: 320, rule: "Sapa chỉ đi xe ≤ 16 chỗ" }],
  ["TRANSPORT", "NORTH", "Hà Nội - Sapa - Hà Nội (2 ngày)", "VEHICLE_TRIP", 7_000_000, { vehicle: "16 chỗ", km: 1000 }],
  ["TRANSPORT", "NORTH", "Hà Nội - Sapa - Hà Nội (2 ngày)", "VEHICLE_TRIP", 11_000_000, { vehicle: "29 chỗ", km: 1000, rule: "Xe trên 16 chỗ không vào thị trấn, phải thuê thêm xe ≤ 16 chỗ" }],
  ["TRANSPORT", "NORTH", "Sapa: KS - Cát Cát / Bản Mòng - KS (2 chiều)", "VEHICLE_TRIP", 300_000, { vehicle: "7 chỗ", rule: "Thị trấn Sapa chỉ cho xe ≤ 16 chỗ; thứ 6 – CN chỉ xe local" }],
  ["TRANSPORT", "NORTH", "Sapa: KS - Cát Cát / Bản Mòng - KS (2 chiều)", "VEHICLE_TRIP", 450_000, { vehicle: "16 chỗ", rule: "Thị trấn Sapa chỉ cho xe ≤ 16 chỗ; thứ 6 – CN chỉ xe local" }],
  ["TRANSPORT", "NORTH", "Sapa: KS - ga cáp treo Fansipan - KS (2 chiều)", "VEHICLE_TRIP", 300_000, { vehicle: "7 chỗ", rule: "Thị trấn Sapa chỉ cho xe ≤ 16 chỗ; thứ 6 – CN chỉ xe local" }],
  ["TRANSPORT", "NORTH", "Sapa: KS - ga cáp treo Fansipan - KS (2 chiều)", "VEHICLE_TRIP", 450_000, { vehicle: "16 chỗ", rule: "Thị trấn Sapa chỉ cho xe ≤ 16 chỗ; thứ 6 – CN chỉ xe local" }],
  ["TRANSPORT", "NORTH", "Sapa: đưa đón trong thị trấn (bến xe ↔ KS, đi ăn, Moana) 1 lượt", "VEHICLE_TRIP", 200_000, { vehicle: "16 chỗ", rule: "Thị trấn Sapa chỉ cho xe ≤ 16 chỗ; thứ 6 – CN chỉ xe local" }],
  ["TRANSPORT", "NORTH", "Hà Nội city tour cả ngày", "VEHICLE_TRIP", 1_200_000, { vehicle: "7 chỗ" }],
  ["TRANSPORT", "CENTRAL", "Đà Nẵng – Hội An 1 chiều", "VEHICLE_TRIP", 400_000, { vehicle: "7 chỗ", km: 30 }],
  ["TRANSPORT", "CENTRAL", "Đà Nẵng – Huế qua đèo Hải Vân", "VEHICLE_TRIP", 1_900_000, { vehicle: "7 chỗ", km: 110, hidden: true }],
  ["JOIN_TOUR", "NORTH", "Tour ghép Ninh Bình 1 ngày", "PAX", 850_000, { small: 990_000, desc: "Full-day small-group tour to Hoa Lu ancient capital and Tam Coc by rowing boat, with buffet lunch." }],
  ["JOIN_TOUR", "NORTH", "Tour ghép Hạ Long 1 ngày (tàu)", "PAX", 1_030_000, { peak: 1_150_000, desc: "Day cruise on Ha Long Bay with seafood lunch, Sung Sot cave and kayaking." }],
  ["HOTEL", "NORTH", "Khách sạn Hoa Sen Hà Nội – Deluxe", "ROOM_NIGHT", 1_350_000, { weekend: 1_500_000, peak: 1_650_000, tet: 2_100_000, desc: "Boutique 4-star hotel in the Old Quarter." }],
  ["HOTEL", "NORTH", "Mây Núi Sapa Lodge – Bungalow", "ROOM_NIGHT", 1_800_000, { weekend: 2_100_000, peak: 2_300_000, desc: "Eco lodge with mountain-view bungalows in Muong Hoa valley." }],
  ["CRUISE", "NORTH", "Du thuyền Ngọc Trai 2N1Đ – Cabin Deluxe", "ROOM_NIGHT", 3_900_000, { weekend: 4_300_000, peak: 4_600_000, tet: 5_200_000, desc: "Overnight Lan Ha Bay cruise, all meals and activities included." }],
  ["HOTEL", "CENTRAL", "Hội An Riverside Retreat – Superior", "ROOM_NIGHT", 1_250_000, { peak: 1_450_000 }],
  ["GUIDE", "NORTH", "Guide tiếng Anh cả ngày", "DAY", 800_000, { tet: 1_200_000 }],
  ["GUIDE", "CENTRAL", "Guide tiếng Anh cả ngày", "DAY", 750_000],
  ["MEAL", "NORTH", "Bữa trưa nhà hàng địa phương", "MEAL", 250_000, { noVat: true }],
  ["TICKET", "NORTH", "Vé cáp treo Fansipan", "TICKET", 800_000],
  ["TICKET", "NORTH", "Vé thuyền Tràng An", "TICKET", 250_000],
  ["TICKET", "NORTH", "Thuyền Tam Cốc", "ITEM", 500_000, { perPax: 2 }],
  ["TICKET", "CENTRAL", "Vé tham quan phố cổ Hội An", "TICKET", 120_000],
  ["WATER", "NORTH", "Nước uống trên xe", "DAY", 20_000, { default: true }],
  ["EVISA", "NORTH", "eVisa Việt Nam 30 ngày", "PAX", 650_000],
  ["SURCHARGE", "NORTH", "Phụ thu phòng đơn (tham khảo)", "ROOM_NIGHT", 600_000],
  // Các ca khó của danh mục (12/2026): nhiều nơi cùng có phòng Deluxe, giá cũ, trùng giá, cabin, tàu trọn chuyến, giá USD
  ["HOTEL", "NORTH", "Phố Cổ Boutique – Deluxe", "ROOM_NIGHT", 950_000, { weekend: 1_050_000, peak: 1_150_000, span: [-1, 0] }],
  ["HOTEL", "NORTH", "Phố Cổ Boutique – Family Suite", "ROOM_NIGHT", 1_700_000, { span: [-1, -1] }],
  ["HOTEL", "NORTH", "Khách sạn Hoa Sen Hà Nội – Suite", "ROOM_NIGHT", 2_400_000, { peak: 2_800_000, tet: 3_600_000 }],
  ["HOTEL", "SOUTH", "Bến Thuyền Saigon Hotel – Deluxe", "ROOM_NIGHT", 95, { peak: 115, usd: true }],
  ["CRUISE", "NORTH", "Du thuyền Hải Âu – 2N1Đ – Deluxe Double", "PAX", 5_200_000, { peak: 6_000_000, note: "giá / cabin", span: [-1, 0] }],
  ["CRUISE", "NORTH", "Du thuyền Hải Âu – 3N2Đ – Deluxe Double", "PAX", 9_600_000, { note: "giá / cabin" }],
  ["CRUISE", "NORTH", "Du thuyền Hải Âu – 2N1Đ – Suite Balcony", "PAX", 7_400_000, { clash: 2_100_000 }],
  // Tàu bán theo khách: đổi qua lại với tàu bán theo cabin
  ["CRUISE", "NORTH", "Du thuyền Sao Biển – 2N1Đ – Ocean Double", "PAX", 2_900_000, { note: "giá / khách" }],
  ["CRUISE", "NORTH", "Du thuyền Sao Biển – 2N1Đ – Ocean Suite", "PAX", 3_600_000, { note: "giá / khách" }],
  // Cùng dịch vụ, khác loại: bảng tính giá gom 1 dòng có ô chọn loại
  ["JOIN_TOUR", "NORTH", "Tour ghép vịnh Lan Hạ 1 ngày · Tàu Sao Biển (5*)", "PAX", 1_890_000],
  ["JOIN_TOUR", "NORTH", "Tour ghép vịnh Lan Hạ 1 ngày · Tàu Cánh Buồm (4*)", "PAX", 1_600_000],
  ["JOIN_TOUR", "NORTH", "Tour ghép vịnh Lan Hạ 1 ngày · Tàu Bình Minh (3*)", "PAX", 1_050_000],
];

const SUPPLIER_OF: Partial<Record<string, string>> = {
  "TRANSPORT|NORTH": "Xe Minh Phát",
  "TRANSPORT|CENTRAL": "Vận tải Sông Hàn",
  "GUIDE|NORTH": "Guide tự do",
  "GUIDE|CENTRAL": "Guide tự do",
  "TICKET|NORTH": "Vé thắng cảnh (mua tại chỗ)",
};

/** Giá riêng NCC so với giá chuẩn (demo GĐ2): NCC ưu tiên rẻ hơn ~5% */
const SUPPLIER_DISCOUNT = 0.95;

export function seedCatalog(id: (p: string) => string, year: number): { suppliers: Supplier[]; products: Product[]; productPrices: ProductPrice[]; supplierProducts: SupplierProduct[] } {
  const suppliers = SUPPLIERS.map((s) => ({ ...s, id: id("sup") }));
  const byName = new Map(suppliers.map((s) => [s.name, s.id]));
  const products: Product[] = [];
  const productPrices: ProductPrice[] = [];
  const supplierProducts: SupplierProduct[] = [];
  for (const [i, [category, region, name, unit, cost, o = {}]] of PRODUCTS.entries()) {
    // Khách sạn / du thuyền: dịch vụ của 1 NCC (hạng phòng); còn lại là dịch vụ chung, NCC ưu tiên qua supplier_product
    const owner = suppliers.find((s) => name.startsWith(s.name));
    const generic = SUPPLIER_OF[`${category}|${region}`];
    const room = owner ? name.slice(owner.name.length).replace(/^\s*[–—-]\s*/, "").trim() : "";
    const p: Product = {
      id: id("prd"), category, region, name, unit, vehicle: o.vehicle, km: o.km, supplierId: owner?.id,
      serviceCode: owner?.code, optionLabel: room || undefined, vehicleSeats: o.vehicle ? Number(/^(\d+)/.exec(o.vehicle)?.[1]) || undefined : undefined,
      ruleNote: o.rule, descriptionEn: o.desc, active: true, quoteSort: o.hidden ? undefined : (i + 1) * 10, quoteDefault: !!o.default, perPax: o.perPax,
    };
    products.push(p);
    const span = o.span ?? [-1, 1];
    const years = Array.from({ length: span[1] - span[0] + 1 }, (_, k) => year + span[0] + k);
    const gid = generic ? byName.get(generic) : undefined;
    if (gid && !owner) {
      supplierProducts.push({ id: id("spr"), supplierId: gid, productId: p.id, preferred: true, active: true });
      for (const y of category === "TRANSPORT" ? [] : years) {
        productPrices.push({ id: id("prc"), productId: p.id, supplierId: gid, season: "NORMAL", validFrom: `${y}-01-01`, validTo: `${y}-12-31`, dayType: "ALL", currency: "VND", cost: Math.round((cost * SUPPLIER_DISCOUNT) / 1000) * 1000 });
      }
    }
    const add = (season: Season, from: string, to: string, c: number, dayType: DayType = "ALL", pax?: [number, number]) =>
      productPrices.push({ id: id("prc"), productId: p.id, season, validFrom: from, validTo: to, dayType, cost: c, minPax: pax?.[0], maxPax: pax?.[1], currency: o.usd ? "USD" : "VND", ...(o.note ? { note: o.note } : {}), ...(o.noVat ? { vatIncluded: false } : {}) });
    for (const y of years) {
      add("NORMAL", `${y}-01-01`, `${y}-12-31`, cost);
      if (o.weekend) add("NORMAL", `${y}-01-01`, `${y}-12-31`, o.weekend, "WEEKEND");
      if (o.small) add("NORMAL", `${y}-01-01`, `${y}-12-31`, o.small, "ALL", [1, 2]);
      if (o.peak) add("PEAK", `${y}-07-01`, `${y}-08-31`, o.peak);
      if (o.peak) add("PEAK", `${y}-12-20`, `${y}-12-31`, o.peak);
      if (o.clash) add("NORMAL", `${y}-01-01`, `${y}-12-31`, o.clash);
      const tet = tetDay(y);
      if (o.tet && tet) add("TET", addDays(tet, -2), addDays(tet, 5), o.tet);
    }
  }
  // Mã dịch vụ / mã lựa chọn (D22): cùng loại + vùng + tên = một dịch vụ, mỗi xe / hạng phòng một lựa chọn
  const svcOf = new Map<string, string>();
  const takenSvc: string[] = [];
  const takenCode: string[] = [];
  for (const p of products) {
    const key = `${p.category}|${p.region}|${p.name.split(" — ")[0].toLowerCase()}`;
    let svc = p.serviceCode ?? svcOf.get(key);
    if (!svc) {
      svc = suggestServiceCode(p.category, `${p.name.split(" — ")[0]}${p.region ? ` ${p.region}` : ""}`, takenSvc);
      takenSvc.push(svc);
      svcOf.set(key, svc);
    }
    p.serviceCode = svc;
    p.code = suggestProductCode(svc, p.optionLabel, p.vehicleSeats, takenCode);
    takenCode.push(p.code);
  }
  return { suppliers, products, productPrices, supplierProducts };
}
