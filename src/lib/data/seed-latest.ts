import type { Product } from "../domain/catalog";
import { suggestProductCities, type City } from "../domain/city";
import type { OpsService, SupplierPayment } from "../domain/types";
import { sendFormVersion } from "./booking-form";
import { fromRow, insertRow, updateRow } from "./rows";
import { FORM_V2_CUSTOMER, PAX_CHANGE_CUSTOMER } from "./seed-cases";
import type { Query } from "./sql";

/** Dữ liệu GIẢ cho các phần chỉ dựng được trong DB (12/2026): xe theo tuyến, Booking form v2, đề nghị thanh toán đủ trạng thái, email… */

type RouteDef = { code: string; name: string; region: string; km: number; kind: string; days?: number; mountain?: boolean; maxSeats?: number; note?: string; toll?: number; sort: number };
/** Tuyến trùng tên dịch vụ xe trong seed-catalog → nối vào dịch vụ đó (giá trọn = giá ở seed-catalog); tuyến khác tính theo km */
const ROUTES: RouteDef[] = [
  { code: "DEMO-HN-APT", name: "Đón/tiễn sân bay Nội Bài", region: "NORTH", km: 30, kind: "TRANSFER", sort: 10 },
  { code: "DEMO-HN-HL", name: "Hà Nội – Hạ Long 1 chiều", region: "NORTH", km: 170, kind: "TRANSFER", toll: 1, sort: 20 },
  { code: "DEMO-HN-SP", name: "Hà Nội – Sapa 1 chiều", region: "NORTH", km: 320, kind: "TRANSFER", maxSeats: 16, note: "Sapa chỉ đi xe ≤ 16 chỗ", sort: 30 },
  { code: "DEMO-HN-CITY", name: "Hà Nội city tour cả ngày", region: "NORTH", km: 60, kind: "DAY", sort: 40 },
  { code: "DEMO-HN-NB", name: "Hà Nội – Ninh Bình – Hà Nội", region: "NORTH", km: 220, kind: "DAY", sort: 50 },
  { code: "DEMO-HN-HG-4D", name: "Hà Nội – Hà Giang – Hà Nội (4 ngày)", region: "NORTH", km: 750, kind: "MULTI_DAY", days: 4, mountain: true, maxSeats: 29, sort: 60 },
  { code: "DEMO-DN-HA", name: "Đà Nẵng – Hội An 1 chiều", region: "CENTRAL", km: 30, kind: "TRANSFER", sort: 70 },
  { code: "DEMO-DN-HUE", name: "Đà Nẵng – Huế qua đèo Hải Vân", region: "CENTRAL", km: 110, kind: "DAY", sort: 80 },
  { code: "DEMO-DN-BANA", name: "Đà Nẵng – Bà Nà – Đà Nẵng", region: "CENTRAL", km: 80, kind: "DAY", sort: 90 },
];
/** Định mức đ/km theo miền: 7 / 16 / 29 / 45 chỗ */
const STD: Record<string, number[]> = { NORTH: [8_000, 10_000, 14_000, 19_000], CENTRAL: [8_500, 10_500, 15_000, 20_000] };
const VEHICLES = ["V7", "V16", "V29", "V45"];

/** Xe: tuyến + định mức (báo giá) + biểu giá 3 nhà xe (điều hành) → `sync_transport_catalog` sinh dịch vụ + giá */
async function seedTransport(q: Query) {
  const y = new Date().getUTCFullYear();
  await q("DELETE FROM app.transport_route WHERE import_tag = 'demo'");
  await q("DELETE FROM app.toll_segment WHERE import_tag = 'demo'");
  const veh = new Map((await q<{ id: string; code: string }>("SELECT id, code FROM app.vehicle_type")).map((v) => [v.code, v.id]));
  const cities = (await q("SELECT * FROM app.city")).map((x) => fromRow<City>(x)).map((c) => ({ ...c, aliases: c.aliases ?? [] }));
  const toll = await insertRow(q, "toll_segment", { code: "DEMO-HN-HP", name: "Cao tốc Hà Nội – Hải Phòng (mẫu)", region: "NORTH", km: 105, priceC1: 210_000, priceC2: 330_000, priceC3: 500_000, importTag: "demo" });
  const fixed: { route: string; vehicle: string; price: number; region: string }[] = [];
  for (const { toll: passes, maxSeats, ...r } of ROUTES) {
    const cityIds = suggestProductCities({ name: r.name, category: "TRANSPORT", region: r.region } as Product, cities);
    const id = await insertRow(q, "transport_route", { ...r, maxSeats, importTag: "demo" });
    await q("UPDATE app.transport_route SET city_ids = $2::uuid[] WHERE id = $1", [id, cityIds]);
    if (passes) await q("INSERT INTO app.transport_route_toll (route_id, segment_id, passes) VALUES ($1, $2, $3)", [id, toll, passes]);
    const ps = await q<{ id: string; vehicle: string; cost: string }>(
      `SELECT DISTINCT ON (p.id) p.id, p.vehicle, x.cost FROM app.product p JOIN app.product_price x ON x.product_id = p.id
        WHERE p.category = 'TRANSPORT' AND p.name = $1 AND p.region = $2 AND x.supplier_id IS NULL ORDER BY p.id, x.valid_from DESC`, [r.name, r.region]);
    for (const p of ps) {
      const v = veh.get(`V${parseInt(p.vehicle, 10)}`)!;
      await q("DELETE FROM app.product_price WHERE product_id = $1", [p.id]); // giá do định mức + biểu giá sinh lại
      await q("UPDATE app.product SET transport_route_id = $2, vehicle_type_id = $3 WHERE id = $1", [p.id, id, v]);
      await q("INSERT INTO app.transport_std_price (route_id, vehicle_type_id, price) VALUES ($1, $2, $3)", [id, v, Number(p.cost)]);
      fixed.push({ route: id, vehicle: v, price: Number(p.cost), region: r.region });
    }
    // Tuyến giá trọn: loại xe chưa ghi giá thì không có giá (db/0171) → ghi đủ 16 / 29 chỗ theo tỉ lệ đ/km, chừa xe 45 chỗ làm ca "chưa có giá"
    const known = ps.map((p) => ({ i: VEHICLES.indexOf(`V${parseInt(p.vehicle, 10)}`), cost: Number(p.cost) })).sort((a, b) => b.i - a.i), rates = STD[r.region] ?? STD.NORTH;
    for (const [i, code] of VEHICLES.entries()) {
      if (!known.length || code === "V45" || parseInt(code.slice(1), 10) > (maxSeats ?? 99) || known.some((k) => k.i === i)) continue;
      const base = known.find((k) => k.i < i) ?? known[known.length - 1];
      await q("INSERT INTO app.transport_std_price (route_id, vehicle_type_id, price) VALUES ($1, $2, $3)", [id, veh.get(code), Math.round((base.cost * rates[i]) / rates[base.i] / 50_000) * 50_000]);
    }
  }
  // Không đè định mức thật nếu database đã có
  for (const [region, rates] of Object.entries(STD)) for (const [i, per] of rates.entries()) {
    await q("INSERT INTO app.transport_std_rate (region, vehicle_type_id, per_km) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [region, veh.get(VEHICLES[i]), per]);
  }
  const sup = async (code: string) => (await q<{ id: string }>("SELECT id FROM app.supplier WHERE code = $1", [code]))[0].id;
  const tariff = async (supplierId: string, region: string, name: string, years: [number, number], perKm: number[], o: Record<string, unknown>, share?: number) => {
    const id = await insertRow(q, "transport_tariff", { supplierId, name, region, validFrom: `${y + years[0]}-01-01`, validTo: `${y + years[1]}-12-31`, importTag: "demo", ...o });
    for (const [i, per] of perKm.entries()) await q("INSERT INTO app.transport_tariff_rate (tariff_id, vehicle_type_id, per_km) VALUES ($1, $2, $3)", [id, veh.get(VEHICLES[i]), per]);
    if (share) for (const f of fixed.filter((x) => x.region === region)) {
      await q("INSERT INTO app.transport_tariff_price (tariff_id, route_id, vehicle_type_id, price) VALUES ($1, $2, $3, $4)", [id, f.route, f.vehicle, Math.round((f.price * share) / 1000) * 1000]);
    }
  };
  await tariff(await sup("TRN-HANOI-MINHPHAT"), "NORTH", `Biểu giá ${y}–${y + 1}`, [-1, 1], [7_500, 9_500, 13_000, 18_000], { preferred: true, vatIncluded: true, nightFee: 100_000, overtimeFeeHour: 80_000, overnightFee: 350_000, holidayPct: 30, mountainPct: 10 }, 0.95);
  // Nhà xe thứ hai chỉ có biểu giá tới hết năm nay
  await tariff(await sup("TRN-HANOI-BACHA"), "NORTH", `Biểu giá ${y}`, [0, 0], [7_000, 9_800, 13_500], { tollIncluded: true, overnightFee: 300_000 });
  await tariff(await sup("TRN-DA_NANG-SONGHAN"), "CENTRAL", `Biểu giá ${y}–${y + 1}`, [-1, 1], [8_000, 10_000, 14_500], { preferred: true, nightFee: 100_000, holidayPct: 25 }, 0.95);
  await q("SELECT app.sync_transport_catalog()");
  // Thứ tự ở bảng tính giá: tuyến mới xếp sau các tuyến có sẵn; tuyến Hải Vân vẫn ẩn như seed-catalog
  await q("UPDATE app.product p SET quote_sort = 60 + r.sort FROM app.transport_route r WHERE r.id = p.transport_route_id AND r.import_tag = 'demo' AND r.code IN ('DEMO-HN-NB', 'DEMO-HN-HG-4D', 'DEMO-DN-BANA')");
}

/** Sales gửi cập nhật Booking form (v2): dòng đã đặt → Cần đổi / Cần huỷ, dòng mới → chờ đặt */
async function seedFormV2(q: Query) {
  const [b] = await q<{ id: string; sales_id: string; accepted_quote_id: string | null; form_note: string | null; adults: number; children: number; start: string }>(
    "SELECT id, sales_id, accepted_quote_id, form_note, adults, children, to_char(start_date, 'YYYY-MM-DD') AS start FROM app.booking WHERE customer_name = $1", [FORM_V2_CUSTOMER]);
  const item = async (name: string) => (await q<{ id: string }>("SELECT id FROM app.booking_form_item WHERE booking_id = $1 AND description LIKE $2 ORDER BY date LIMIT 1", [b.id, `${name}%`]))[0].id;
  await updateRow(q, "booking_form_item", await item("Du thuyền Ngọc Trai"), { quantity: 2, note: "Khách đi thêm bạn — đổi thành 2 cabin" });
  await updateRow(q, "booking_form_item", await item("Hà Nội city tour"), { removed: true });
  await q("INSERT INTO app.booking_form_item (booking_id, category, date, region, description, quantity, note, sort) VALUES ($1, 'MEAL', $2::date + 1, 'Hà Nội', 'Bữa tối kỷ niệm ngày cưới', 2, 'Bàn cạnh cửa sổ', 99)", [b.id, b.start]);
  const services = (await q("SELECT * FROM app.ops_service WHERE booking_id = $1", [b.id])).map((r) => fromRow<OpsService>(r));
  const paid = (await q("SELECT ops_service_id FROM app.fin_txn WHERE ops_service_id IS NOT NULL AND booking_id = $1", [b.id])).map((r) => fromRow<SupplierPayment>(r));
  await sendFormVersion(q, { id: b.id, acceptedQuoteId: b.accepted_quote_id ?? undefined, formNote: b.form_note ?? undefined, adults: b.adults, children: b.children }, b.sales_id, { services, supplierPayments: paid, quoteLines: [] });
}

/** Khách thêm 1 người sau khi đã gửi điều hành: Booking form báo số khách chưa gửi, chương trình chính lệch số khách */
async function seedPaxChange(q: Query) {
  const [b] = await q<{ id: string }>("UPDATE app.booking SET adults = adults + 1 WHERE customer_name = $1 RETURNING id", [PAX_CHANGE_CUSTOMER]);
  await q("UPDATE app.request SET pax = pax + 1 WHERE booking_id = $1", [b.id]);
}

/** Thu chi: đề nghị đã chi / bị từ chối / tạm ứng guide, khoản kế toán đã xác nhận / chưa thấy tiền, giao dịch đã huỷ */
async function seedMoneyStates(q: Query) {
  const user = async (role: string) => (await q<{ id: string }>("SELECT id FROM app.app_user WHERE role = $1 AND active ORDER BY created_at, email LIMIT 1", [role]))[0]?.id;
  const acc = await user("ACCOUNTANT");
  // Đã chi: gắn đề nghị vào khoản trả NCC gần nhất có người điều hành phụ trách
  const [t] = await q<{ id: string; amount: string; booking_id: string; ops_service_id: string; account_id: string; date: string; supplier_id: string; supplier_name: string; owner: string }>(
    `SELECT t.id, t.amount, t.booking_id, t.ops_service_id, t.account_id, to_char(t.date, 'YYYY-MM-DD') AS date, o.supplier_id, o.supplier_name, b.ops_owner_id AS owner
       FROM app.fin_txn t JOIN app.ops_service o ON o.id = t.ops_service_id JOIN app.booking b ON b.id = t.booking_id
      WHERE t.kind = 'SUPPLIER_PAY' AND t.voided_at IS NULL AND t.batch_id IS NULL AND o.supplier_id IS NOT NULL AND b.ops_owner_id IS NOT NULL AND b.ops_status = 'COMPLETED' ORDER BY t.date DESC, t.id LIMIT 1`);
  if (t) {
    const id = await insertRow(q, "payment_request", { supplierId: t.supplier_id, supplierName: t.supplier_name, kind: "FULL", amount: t.amount, dueDate: t.date, status: "PAID", requestedById: t.owner, orderedById: acc, orderedAt: `${t.date}T02:00:00Z`, paidById: acc, paidAt: `${t.date}T08:00:00Z`, paidDate: t.date, paidAccountId: t.account_id });
    await insertRow(q, "payment_request_line", { requestId: id, bookingId: t.booking_id, opsServiceId: t.ops_service_id, amount: t.amount });
    await q("UPDATE app.fin_txn SET payment_request_id = $2 WHERE id = $1", [t.id, id]);
  }
  // Bị từ chối (thiếu chứng từ) + tạm ứng guide chờ lập lệnh, cùng booking đang có Booking form v2
  const [b] = await q<{ id: string; ops_owner_id: string; guide: string; guide_name: string }>(
    `SELECT b.id, b.ops_owner_id, r.id AS guide, r.name AS guide_name FROM app.booking b JOIN app.resource_assignment a ON a.booking_id = b.id JOIN app.resource r ON r.id = a.resource_id AND r.kind = 'GUIDE' WHERE b.customer_name = $1 LIMIT 1`, [FORM_V2_CUSTOMER]);
  const [s] = await q<{ id: string; supplier_id: string; supplier_name: string; amt: string }>(
    `SELECT o.id, o.supplier_id, o.supplier_name, round(o.unit_price * o.quantity) AS amt FROM app.ops_service o
      WHERE o.booking_id = $1 AND o.supplier_id IS NOT NULL AND o.unit_price > 0 AND o.pending_action IS NULL AND NOT EXISTS (SELECT 1 FROM app.payment_request_line l WHERE l.ops_service_id = o.id) ORDER BY o.date, o.id LIMIT 1`, [b.id]);
  const rejected = await insertRow(q, "payment_request", { supplierId: s.supplier_id, supplierName: s.supplier_name, kind: "FULL", amount: s.amt, status: "REJECTED", requestedById: b.ops_owner_id, rejectReason: "Thiếu xác nhận giá của NCC", rejectedById: acc, rejectedAt: new Date() });
  await insertRow(q, "payment_request_line", { requestId: rejected, bookingId: b.id, opsServiceId: s.id, amount: s.amt });
  const adv = await insertRow(q, "payment_request", { resourceId: b.guide, supplierName: b.guide_name, kind: "ADVANCE", amount: 3_000_000, status: "PENDING", requestedById: b.ops_owner_id, note: "Vé tham quan + ăn trưa dọc đường" });
  await insertRow(q, "payment_request_line", { requestId: adv, bookingId: b.id, amount: 3_000_000 });
  // Khoản sales báo: 1 khoản kế toán chưa thấy tiền, 1 khoản cũ đã xác nhận
  await q(`UPDATE app.fin_txn SET flag_note = 'Chưa thấy tiền về, nhờ xin ảnh chuyển khoản', flagged_at = now(), flagged_by_id = $1 WHERE id = (SELECT id FROM app.fin_txn WHERE needs_confirm AND voided_at IS NULL ORDER BY date, id LIMIT 1)`, [acc]);
  await q(`UPDATE app.fin_txn SET confirmed_at = now(), confirmed_by_id = $1 WHERE id = (SELECT id FROM app.fin_txn WHERE kind = 'CUSTOMER_IN' AND NOT needs_confirm AND voided_at IS NULL ORDER BY date DESC, id LIMIT 1)`, [acc]);
  // Ghi nhầm rồi huỷ
  await q(`INSERT INTO app.fin_txn (date, kind, account_id, amount, currency, category_id, note, created_by_id, voided_at, voided_by_id, void_reason)
           SELECT current_date - 2, 'EXPENSE', a.id, 600000, 'VND', c.id, 'Ghi trùng tiền văn phòng phẩm', $1, now(), $1, 'Ghi trùng' FROM app.fin_account a, app.fin_category c
            WHERE a.name = 'Tiền mặt' AND c.name = 'Văn phòng phẩm, công cụ dụng cụ' LIMIT 1`, [acc]);
}

/** Email đã gửi từ app (ghi log), tour mẫu đủ ô gợi ý, yêu cầu NCC nối hồ sơ */
async function seedMisc(q: Query) {
  await q("DELETE FROM app.email_log WHERE from_email LIKE '%@emoasia.demo'");
  const logs = await q<{ id: string; booking_id: string | null; request_id: string | null; user_id: string; body: string; email: string }>(
    `SELECT m.id, m.booking_id, m.request_id, m.user_id, m.body, c.email FROM app.message_log m JOIN app.request r ON r.id = m.request_id JOIN app.customer c ON c.id = r.customer_id WHERE m.channel = 'EMAIL' AND c.email IS NOT NULL`);
  for (const m of logs) {
    await updateRow(q, "message_log", m.id, { emailStatus: "LOGGED", emailTo: m.email });
    await insertRow(q, "email_log", { userId: m.user_id, kind: "CUSTOMER", requestId: m.request_id, bookingId: m.booking_id, messageLogId: m.id, fromEmail: "sales@emoasia.demo", toEmails: JSON.stringify([m.email]), subject: "Your Vietnam itinerary", body: m.body, status: "LOGGED" });
  }
  await q("UPDATE app.supplier_request r SET supplier_id = s.id FROM app.supplier s WHERE r.supplier_id IS NULL AND lower(s.name) = lower(r.supplier_name)");
  await q("UPDATE app.tour_product SET region = regions[1], price_checked_at = now(), season_note = 'Đẹp nhất tháng 10 – 4', tags = 'miền Bắc, gia đình, nhẹ nhàng' WHERE code = 'DEMO-NORTH-4D'");
  await q("UPDATE app.tour_product SET price_checked_at = now() - interval '60 days' WHERE code = 'DEMO-HN-CITY'"); // giá lâu chưa kiểm lại
  await q("UPDATE app.notification SET read_at = created_at WHERE id = (SELECT id FROM app.notification ORDER BY created_at LIMIT 1)");
}

export async function seedLatest(q: Query) {
  await seedTransport(q);
  await seedFormV2(q);
  await seedPaxChange(q);
  await seedMoneyStates(q);
  await seedMisc(q);
}
