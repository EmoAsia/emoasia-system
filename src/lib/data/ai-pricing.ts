import { HOTEL_RULE, LEAN_RULE } from "../domain/private-tour";
import "server-only";
import { priceProgram, pricingKey } from "../ai/quote-services";
import { ScanError } from "../ai/scan";
import { aiModelFor } from "../domain/ai-models";
import { todayISO } from "../domain/dates";
import { swappedOut } from "../domain/ai-quote";
import { pickNewLines, serviceAiInput, type ServicePick, type SuggestLine } from "../domain/service-suggest";
import type { Settings, User } from "../domain/types";
import { maskContacts } from "../mcp/mask";
import { planServices, priceSheet, refOf, reviewNotes } from "../mcp/quote-pricing";
import { ToolError, type ToolCtx } from "../mcp/tools";
import type { ServiceAiDraft } from "@/app/actions/quote-ai";
import { citiesData } from "./cities";
import { audit, dbWithCatalog, productGroupIndex, withQuotes } from "./repo";
import { sql } from "./sql";

/** Số lần gọi AI thật mỗi người trong 24 giờ */
const DAILY_LIMIT = 100;

export type ServiceAiOut = {
  picks: ServicePick[];
  /** Chỗ AI đã đoán · câu cần sales trả lời · cảnh báo còn lại của app */
  assumptions: string[]; questions: string[]; notes: string[];
  /** AI dừng giữa chừng (hết giờ): danh sách có thể chưa đủ */
  partial?: boolean;
};

/** Báo giá chạy trọn chuỗi: dòng đang có chép từ tour mẫu, không phải sales chọn, và không ai trả lời được giữa chừng */
const FREE = `<selected_lines_come_from_sample_tours>
The software copied the lines in <already_selected> from sample tours; no person chose them. Change or remove any that do not fit this customer. When neither the program nor the customer names a hotel or overnight cruise, choose one that fits their standard and budget, preferring one already selected, and make it your first question. Standard: ${HOTEL_RULE}. ${LEAN_RULE}. Stay within the customer's budget when they gave one and the program allows it.
A selected line shown with a cost and no code is a service the company priced itself for that sample day. When the program still has what it names, keep it instead of adding the same thing under custom without a price, and leave out other lines it already covers.
In finish, list under extras the custom services without a price that are a small add-on inside a sample day (a class, a demonstration, a tasting, a show) and that the customer never asked for, not even in general words such as "local experience" or "cooking". The software takes them out of the program and tells the sales person, so ask nothing about them. Never list a hotel, transport, guide, meal, flight, the ticket of a sight the day is built around, or anything the customer mentioned. Not sure: do not list it, ask for the price instead.
</selected_lines_come_from_sample_tours>`;

/**
 * AI chọn dịch vụ trên bản nháp tạm, không ghi báo giá. Hai nơi gọi:
 * - nút "AI tính giá": dòng sales đã chọn bị khoá, trả danh sách để duyệt;
 * - báo giá trọn chuỗi (`free`): được đổi mọi dòng, trả toàn bộ dòng để lưu vào bản nháp mới.
 */
export async function priceDraft(o: {
  user: User; quoteId: string; request?: string; settings: Settings; start: ServiceAiDraft; free?: boolean;
}): Promise<{ error: string } | { out: ServiceAiOut; lines?: ServiceAiDraft["lines"]; extras?: string[]; cached?: boolean }> {
  const { user, quoteId, settings, start, free } = o;
  const [cities, all] = await Promise.all([citiesData(), dbWithCatalog()]);
  const d = await withQuotes(all, [quoteId]);
  const groups = productGroupIndex(d.products);
  const ctx: ToolCtx = { user, d, today: todayISO(), baseUrl: "", draft: start };
  const name = (id?: string | null) => { const c = cities.find((x) => x.id === id); return c?.nameEn || c?.nameVi; };

  try {
    // Đường dẫn báo giá không giúp gì cho việc chọn, bỏ cho đỡ chữ
    const { url: _u, ...sheet } = await priceSheet(ctx, cities, { quoteId });
    const text = serviceAiInput({
      adults: start.adults, children: start.children, infants: start.infants, startDate: start.startDate, sheet, current: free ? start.lines.map((l) => ({ dayNo: l.dayNo, name: l.productId ? `${refOf({ id: l.productId })} | ${l.name}` : l.unitCost > 0 ? `"${l.name}" (custom, cost ${Math.round(l.unitCost)} VND per unit)` : l.name })) : start.lines,
      days: start.days.map((x) => ({
        dayNo: x.dayNo, title: x.title, city: name(x.cityId), dest: x.destCityIds.map((c) => name(c)).filter((y): y is string => !!y), meals: x.meals, content: maskContacts(x.descriptionEn),
      })),
      request: maskContacts(o.request)?.slice(0, 3000),
    }) + (free ? `\n${FREE}` : "");

    const model = aiModelFor(settings, "quoteServices"), hash = pricingKey(text, model);
    const s = await sql();
    const [prev] = free ? [] : await s.query<{ detail: { out?: ServiceAiOut } }>(
      "SELECT detail FROM app.audit_log WHERE entity = 'quote' AND entity_id = $1::uuid AND action = 'quote_ai_services' AND detail->>'hash' = $2 ORDER BY created_at DESC LIMIT 1",
      [quoteId, hash],
    );
    if (prev?.detail?.out && !prev.detail.out.partial) return { out: prev.detail.out, cached: true };
    const [{ n }] = await s.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM app.audit_log WHERE user_id = $1::uuid AND action = 'quote_ai_services' AND created_at > now() - interval '1 day'",
      [user.id],
    );
    if (n >= DAILY_LIMIT) return { error: `Đã dùng hết ${DAILY_LIMIT} lượt AI tính giá trong 24 giờ, thử lại sau` };

    // Dòng sales đã chọn: AI chỉ thêm quanh đó, không bỏ, không đổi số lượng
    const mine = new Set((free ? [] : start.lines).flatMap((l) => (l.productId ? [l.productId, ...(groups.get(l.productId)?.options.map((o) => o.product.id) ?? [])] : [])));
    const isMine = (ref: string) => [...mine].some((id) => id.startsWith(ref.trim().toLowerCase()));
    const myCustom = new Set((free ? [] : start.lines).filter((l) => !l.productId).map((l) => l.name.trim()));
    let notes: string[] = [];
    const run = await priceProgram({
      model, text, free,
      findRooms: async ({ query }) => { const { rooms, note, terms } = await priceSheet(ctx, cities, { quoteId, rooms: query }); return { rooms, note, terms }; },
      setServices: async (a) => {
        const locked = [...(a.remove ?? []).filter((x) => isMine(x.ref)).map((x) => x.ref), ...(a.custom ?? []).filter((x) => myCustom.has(x.name)).map((x) => x.name)];
        if (locked.length) throw new ToolError(`Dòng sales đã chọn, không sửa / bỏ được: ${locked.join(", ")}`);
        const add = a.add?.map((x) => (isMine(x.ref) ? { ref: x.ref, days: x.days } : x));
        const { input: next, summary } = await planServices(ctx, cities, { quoteId, add, remove: a.remove, custom: a.custom });
        // Chỉ giữ dòng dịch vụ: chương trình là của sales
        ctx.draft = { ...ctx.draft!, lines: next.lines };
        notes = summary.notes;
        const swapped = free ? swappedOut(start.lines, next.lines) : [];
        return swapped.length ? { ...summary, notes: [...swapped, ...summary.notes] } : summary;
      },
    });
    const out: ServiceAiOut = {
      picks: pickNewLines(start.lines, ctx.draft!.lines as SuggestLine[], start.days.length),
      assumptions: run.finish?.assumptions ?? [], questions: run.finish?.questions ?? [], notes: reviewNotes(notes),
      ...(run.finish ? {} : { partial: true }),
    };
    await audit(user.id, "quote", quoteId, "quote_ai_services", { model, ...run.usage, turns: run.turns, hash, out });
    if (!out.picks.length && !run.finish) return { error: "AI chưa chọn được dịch vụ nào, thử lại hoặc chọn tay" };
    return { out, ...(free ? { lines: ctx.draft!.lines as ServiceAiDraft["lines"], extras: run.finish?.extras ?? [] } : {}) };
  } catch (err) {
    if (err instanceof ScanError || err instanceof ToolError) return { error: err.message };
    throw err;
  }
}
