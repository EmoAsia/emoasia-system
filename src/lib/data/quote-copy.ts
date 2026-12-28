import { randomUUID } from "node:crypto";
import { bedGuests, singleGuestsOf, type Quote, type QuoteLine } from "@/lib/domain/quote";
import { defaultRooms } from "@/lib/domain/quote-auto";
import { opsServicesFromQuote } from "@/lib/domain/quote-ops";
import type { City } from "@/lib/domain/city";
import type { Booking } from "@/lib/domain/types";
import type { DB } from "./repo";
import { insertMany, insertRow } from "./rows";
import type { Query } from "./sql";

/**
 * Chép nguyên 1 bản (thông tin, ngày, dịch vụ, nội dung) sang chủ khác — dùng lúc chốt: bản được chọn ở request thành
 * chương trình của booking (giữ số RV, trạng thái, xác nhận của khách). Link khách đang giữ và lượt mở chuyển sang bản của booking:
 * sửa chương trình ở booking thì khách mở link cũ vẫn thấy bản đang dùng / dải báo bản mới. Bản gốc giữ lượt mở làm lịch sử.
 * Trả về id bản mới + dòng dịch vụ đã đổi id (để sinh phiếu điều tour trỏ đúng dòng của booking).
 */
export async function copyQuoteTo(
  tx: Query,
  d: Pick<DB, "quoteDays" | "quoteBlocks">,
  src: Quote,
  owner: { bookingId: string },
  srcLines: QuoteLine[],
): Promise<{ id: string; lines: QuoteLine[] }> {
  const {
    id: _id, requestId: _r, bookingId: _b, createdAt: _c, updatedAt: _u, ...rest
  } = src;
  // Mã link là duy nhất → gỡ ở bản gốc trước
  if (src.shareToken) await tx("UPDATE app.quote SET share_token = NULL WHERE id = $1", [src.id]);
  const id = await insertRow(tx, "quote", {
    ...rest, requestId: null, bookingId: owner.bookingId,
    priceLines: JSON.stringify(rest.priceLines ?? []), paxTiers: JSON.stringify(rest.paxTiers ?? []),
    coverageSkips: JSON.stringify(rest.coverageSkips ?? []),
  });
  await insertMany(tx, "quote_day", d.quoteDays.filter((x) => x.quoteId === src.id).map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, quoteId: id })));
  await insertMany(tx, "quote_block", d.quoteBlocks.filter((x) => x.quoteId === src.id).map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, quoteId: id })));
  const lines = srcLines.map((x) => ({ ...x, id: randomUUID(), quoteId: id }));
  await insertMany(tx, "quote_line", lines.map((x) => ({ ...x, dayNo: x.dayNo ?? null, perPax: x.perPax ?? null, km: x.km ?? null })));
  return { id, lines };
}

/**
 * Dòng Phiếu điều tour sinh từ dịch vụ của 1 bản (giá NCC ưu tiên, vùng theo thành phố của ngày) — lúc chốt / đặt bản chính.
 * `cities` tải TRƯỚC khi mở transaction (Postgres nhúng chỉ có 1 kết nối: truy vấn ngoài transaction đang mở sẽ kẹt).
 */
export function opsServicesForQuote(
  d: Pick<DB, "quoteDays" | "products" | "suppliers" | "supplierProducts" | "productPrices" | "settings">,
  quote: Quote,
  lines: QuoteLine[],
  startDate: string,
  pax: number,
  cities: City[],
) {
  const names = new Map(cities.map((c) => [c.id, c.nameVi]));
  // Vùng: dịch vụ gắn đúng một thành phố thì theo dịch vụ (tiễn Nội Bài ngày bay vào Hội An vẫn là Hà Nội), còn lại theo nơi nghỉ đêm của ngày
  const ownCity = (id: string | undefined) => { const c = d.products.find((p) => p.id === id)?.cityIds; return c?.length === 1 ? names.get(c[0]) : undefined; };
  const dayCities = new Map(d.quoteDays.filter((x) => x.quoteId === quote.id && x.cityId && names.has(x.cityId)).map((x) => [x.dayNo, names.get(x.cityId!)!]));
  return opsServicesFromQuote(
    lines,
    startDate,
    new Map(d.products.map((p) => [p.id, p])),
    new Map(d.suppliers.map((x) => [x.id, x])),
    { links: d.supplierProducts, prices: d.productPrices, usdRate: quote.usdRate || d.settings.usdRate, pax },
    dayCities,
    { beds: bedGuests(quote), rooms: defaultRooms(quote), singles: singleGuestsOf(quote) },
  ).map((s) => ({ ...s, region: ownCity(s.productId) ?? s.region }));
}

/** Dịch vụ của bản chính theo dòng báo giá: dòng mới trên phiếu điều tour lấy sẵn NCC + giá NCC như lúc chốt (`sendFormVersion`) */
export function mainQuoteServices(d: DB, b: Pick<Booking, "acceptedQuoteId" | "startDate" | "adults" | "children">, cities: City[]) {
  const q = d.quotes.find((x) => x.id === b.acceptedQuoteId);
  const services = !q || q.pricingMode === "MANUAL" ? [] : opsServicesForQuote(d, q, d.quoteLines.filter((x) => x.quoteId === q.id), b.startDate, b.adults + b.children, cities);
  return new Map(services.map((s) => [s.quoteLineId!, s]));
}
