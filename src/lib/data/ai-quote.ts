import { normMeals } from "../domain/tick-grid";
import "server-only";
import { aiPlanQuote } from "@/app/actions/quote-ai";
import { createQuote, saveQuote, setRequestTourFromQuote } from "@/app/actions/quotes";
import { draftQuoteMessage, writeDays } from "../ai/quote-chain";
import { ScanError } from "../ai/scan";
import { agesInNotes, droppableExtras, kidsWithoutAges, nightsByHotel, samePrice, splitGuests, type AiQuotePrice, type AiQuoteStatus } from "../domain/ai-quote";
import { aiModelFor } from "../domain/ai-models";
import { channelSettings } from "../domain/channel";
import { cleanDraft, contactInChat } from "../domain/chat-reply";
import { todayISO } from "../domain/dates";
import { leadTranscript } from "../domain/lead-fill";
import { blocksForQuote } from "../domain/program";
import { defaultRooms } from "../domain/quote-auto";
import { MAX_QUOTE_DAYS, bedGuests, defaultMargins, quoteTotals, type Quote, type QuoteLine } from "../domain/quote";
import { isPrivateSize } from "../domain/private-tour";
import { quoteFromTour } from "../domain/tour";
import { cleanPlan, composeProgram, type PlanDay } from "../domain/tour-compose";
import type { Lead, User } from "../domain/types";
import { currentThread } from "../inbox";
import { chatConversations } from "../integrations/chat";
import { chatLink } from "../integrations/leads";
import { quoteForEdit, type QuoteEditInput } from "../mcp/edit-data";
import { maskContacts } from "../mcp/mask";
import { planServices } from "../mcp/quote-pricing";
import type { ToolCtx } from "../mcp/tools";
import { actAs } from "../session";
import { leadUrl } from "../trip-nav";
import { priceDraft } from "./ai-pricing";
import { citiesData } from "./cities";
import { costerFor, defaultLines, newQuoteInfo } from "./quote-source";
import { audit, db, dbWithCatalog, getUser, productGroupIndex, withQuotes } from "./repo";
import { insertRow } from "./rows";
import { sql } from "./sql";
import { toursData } from "./tours";

/**
 * Báo giá trọn chuỗi (docs/AI.md): chạy sau khi trả lời trình duyệt (`after()`), nối các bước đã có của app dưới tên người bấm.
 * Mỗi bước ghi vào báo giá nháp ngay khi xong, nên dừng giữa chừng vẫn còn phần đã làm. Không gửi gì cho khách.
 */

export interface AiQuoteOut {
  draft?: string; questions?: string[]; assumptions?: string[];
  /** Giá lúc soạn tin — báo giá sửa sau đó thì tin không còn khớp */
  price?: AiQuotePrice;
  /** Chưa đủ giá (thiếu khách sạn, dịch vụ 0đ): tin không ghi số tiền */
  incomplete?: boolean;
}
export interface AiQuoteRun {
  id: string; requestId: string; quoteId?: string; conversationId?: string; userId: string; status: AiQuoteStatus; step: number; childAges: number[]; out: AiQuoteOut; error?: string; sentAt?: string;
}

/** Quá thời gian chạy tối đa của trang (300 giây) mà vẫn RUNNING = máy chủ đã dừng */
const STALE = "interval '6 minutes'";
const COLS = `id, request_id AS "requestId", quote_id AS "quoteId", conversation_id AS "conversationId", user_id AS "userId", status, step, child_ages AS "childAges", "out", error,
  to_char(sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "sentAt"`;

export async function closeStaleRuns(requestId: string) {
  await (await sql()).query(`UPDATE app.ai_quote_run SET status = 'FAILED', error = 'Dừng giữa chừng, bấm chạy lại', updated_at = now() WHERE request_id = $1::uuid AND status = 'RUNNING' AND created_at < now() - ${STALE}`, [requestId]);
}
export async function latestRun(requestId: string): Promise<AiQuoteRun | undefined> {
  await closeStaleRuns(requestId);
  return (await (await sql()).query<AiQuoteRun>(`SELECT ${COLS} FROM app.ai_quote_run WHERE request_id = $1::uuid ORDER BY created_at DESC LIMIT 1`, [requestId]))[0];
}
export async function runById(id: string): Promise<AiQuoteRun | undefined> {
  return (await (await sql()).query<AiQuoteRun>(`SELECT ${COLS} FROM app.ai_quote_run WHERE id = $1::uuid`, [id]))[0];
}

class Stopped extends Error {}
class Failed extends Error {}

/** Ghi tiến độ; người dùng đã bấm Dừng thì không làm tiếp */
async function progress(id: string, v: { step?: number; quoteId?: string; out?: AiQuoteOut }) {
  const rows = await (await sql()).query(
    `UPDATE app.ai_quote_run SET step = coalesce($2::int, step), quote_id = coalesce($3::uuid, quote_id), "out" = "out" || $4::jsonb, updated_at = now() WHERE id = $1::uuid AND status = 'RUNNING' RETURNING id`,
    [id, v.step ?? null, v.quoteId ?? null, JSON.stringify(v.out ?? {})],
  );
  if (!rows.length) throw new Stopped();
}

const ok = <T extends { error?: string }>(r: T): T => { if (r.error) throw new Failed(r.error); return r; };

/** Bản nháp đọc mới nhất: `updatedAt` phải đúng thì mới lưu được */
async function editable(user: User, quoteId: string) {
  const d = await withQuotes(await dbWithCatalog(), [quoteId]);
  const c: ToolCtx = { user, d, today: todayISO(), baseUrl: "" };
  return { d, c, e: await quoteForEdit(c, quoteId) };
}

export async function runAiQuote(runId: string): Promise<void> {
  const run = await runById(runId);
  if (!run) return;
  await actAs(run.userId, async () => {
    /** Bản trống vừa tạo, chưa có chương trình: hỏng ở đây thì xoá, không để lại revision rỗng */
    let empty: string | undefined;
    try {
      await progress(runId, {});
      const user = await getUser(run.userId), r = (await db()).requests.find((x) => x.id === run.requestId);
      if (!user || !r) throw new Failed("Không tìm thấy request");
      const quoteId = (empty = await newDraft(r));
      await progress(runId, { quoteId });
      const program = await buildProgram(user, r, quoteId, run.childAges);
      empty = undefined;
      await progress(runId, { step: 2, out: { questions: program.questions } });
      const priced = await priceProgramOf(user, r, quoteId);
      const out: AiQuoteOut = { questions: [...priced.questions, ...program.questions], assumptions: [...program.assumptions, ...priced.assumptions], incomplete: priced.incomplete };
      await progress(runId, { step: 3, out });
      await progress(runId, { out: await message(user, r, quoteId, run.conversationId, priced.incomplete) });
      await finish(runId, "DONE");
      await notify(run, r, quoteId, out.questions?.length ?? 0);
    } catch (e) {
      if (empty) await (await sql()).query("DELETE FROM app.quote WHERE id = $1::uuid AND status = 'DRAFT'", [empty]);
      if (e instanceof Stopped) return;
      if (!(e instanceof Failed || e instanceof ScanError)) console.error("ai-quote", e);
      await finish(runId, "FAILED", e instanceof Failed || e instanceof ScanError ? e.message : "Hệ thống gặp lỗi, thử lại");
    }
  });
}

const finish = async (id: string, status: AiQuoteStatus, error?: string) =>
  void (await (await sql()).query("UPDATE app.ai_quote_run SET status = $2, error = $3, updated_at = now() WHERE id = $1::uuid AND status = 'RUNNING'", [id, status, error ?? null]));

/** Bản trống theo request. `createQuote` chuyển trang khi xong (redirect) nên đọc lại bản vừa tạo */
async function newDraft(r: Lead): Promise<string> {
  try {
    const res = await createQuote({ requestId: r.id }, undefined, undefined, undefined, "blank");
    if (res?.error) throw new Failed(res.error);
  } catch (e) {
    if (!String((e as { digest?: unknown }).digest ?? "").startsWith("NEXT_REDIRECT")) throw e;
  }
  const [q] = await (await sql()).query<{ id: string }>("SELECT id FROM app.quote WHERE request_id = $1::uuid ORDER BY revision DESC LIMIT 1", [r.id]);
  if (!q) throw new Failed("Chưa tạo được báo giá");
  return q.id;
}

type ProgramDay = Pick<QuoteEditInput["days"][number], "dayNo" | "title" | "meals" | "cityId" | "descriptionEn">;
/** Chương trình + yêu cầu của khách gửi `writeDays`. `leftOut`: hoạt động phải bỏ khỏi câu chữ */
function daysText({ r, people, ages, cities, days, blank = [], title, intro, leftOut }: {
  r: Lead; people: { adults: number; children: number; infants: number }; ages: number[]; cities: Awaited<ReturnType<typeof citiesData>>; days: ProgramDay[]; blank?: number[]; title: string; intro: string; leftOut?: string[];
}): string {
  const code = (id?: string | null) => cities.find((x) => x.id === id)?.code;
  return [
    `<cities>\n${cities.filter((x) => x.active !== false).map((x) => `${x.code} ${x.nameEn}`).join("\n")}\n</cities>`,
    `<request>\nTravellers: ${people.adults} adults, ${people.children} children, ${people.infants} infants${ages.length ? ` (ages ${ages.join(", ")})` : ""}${isPrivateSize(people.adults + people.children) ? "\nPrivate tour on land (own car and guide) unless the customer asks to join a group; day cruises and the sleeper bus stay shared" : ""}\nArrival: ${r.travelStart}\nLength: ${days.length} days\n${maskContacts(r.customerNotes)?.slice(0, 3000) ?? ""}\n</request>`,
    `<program>\n${days.map((x) => (blank.includes(x.dayNo) ? `Day ${x.dayNo}: (to write)` : `Day ${x.dayNo}: ${x.title}${x.cityId ? ` [night: ${code(x.cityId)}]` : ""}\n${x.meals ? `Meals: ${x.meals}\n` : ""}${x.descriptionEn.slice(0, 6000)}`)).join("\n\n")}\n</program>`,
    `<title>${title}</title>`,
    `<intro>${intro}</intro>`,
    ...(leftOut?.length ? [`<left_out>\n${leftOut.join("\n")}\n</left_out>`] : []),
  ].join("\n");
}

/** Bước 1: AI ghép ngày từ tour mẫu như nút "AI lên chương trình"; ngày không tour nào có thì AI soạn và nhắc đọc lại */
async function buildProgram(user: User, r: Lead, quoteId: string, ages: number[]): Promise<{ questions: string[]; assumptions: string[] }> {
  const { d, e } = await editable(user, quoteId);
  const q = d.quotes.find((x) => x.id === quoteId)!, settings = channelSettings(d.settings, r.channel);
  const people = splitGuests(Math.max(1, r.pax ?? 2), ages, q.childFrom, q.adultFrom);
  if (!people) throw new Failed("Số khách ít hơn số trẻ em, kiểm lại request");
  const { input } = e, pax = people.adults + people.children;
  const [cities, t] = await Promise.all([citiesData(), toursData()]);
  const res = await aiPlanQuote(quoteId, { adults: people.adults, children: people.children, days: input.days.map((x) => ({ dayNo: x.dayNo })) });
  const tours = t.tours.map((tour) => ({ tour, days: t.days.filter((x) => x.tourProductId === tour.id), lines: t.lines.filter((x) => x.tourProductId === tour.id) }));
  let plan = cleanPlan(res.plan ?? [], 0, tours, MAX_QUOTE_DAYS);
  if (!plan.length) {
    // Không tour mẫu nào hợp: AI soạn cả chương trình; không biết số ngày thì chịu
    if (!r.days) throw new Failed(res.error ?? "AI chưa ghép được chương trình từ tour mẫu");
    plan = Array.from({ length: Math.min(r.days, MAX_QUOTE_DAYS) }, (): PlanDay => ({ from: "blank" }));
  }
  const info = { ...newQuoteInfo({ requestId: r.id }, settings, r), ...people, pax }, groups = productGroupIndex(d.products);
  const head = { ...info, rooms: defaultRooms(info) };
  const o = { pax, beds: bedGuests(info), rooms: head.rooms, costOf: costerFor(d, { startDate: r.travelStart, usdRate: input.usdRate }), groupOf: (id: string) => groups.get(id), vehicleRules: d.settings.vehicleRules };
  const c = composeProgram(plan, { days: [], lines: [] as QuoteLine[] }, tours, o, res.baseTourId);
  const lines = [...c.added, ...defaultLines(d, head, c.added, c.days.length)];
  const base = c.baseTourId ? tours.find((x) => x.tour.id === c.baseTourId) : undefined;
  const blocks = base ? blocksForQuote(quoteFromTour(base.tour, base.days, [], t.blocks.filter((x) => x.tourProductId === base.tour.id), o).blocks, d.contentBlocks) : undefined;

  let days = c.days.map((x) => ({
    dayNo: x.dayNo, title: x.title ?? "", meals: x.meals ?? "", overnight: x.overnight ?? "", cityId: x.cityId ?? null, destCityIds: x.destCityIds ?? [], descriptionEn: x.descriptionEn ?? "", imageUrl: x.imageUrl ?? "",
  }));
  const blank = days.filter((x) => !x.descriptionEn.trim()).map((x) => x.dayNo), questions: string[] = !ages.length && kidsWithoutAges(r.customerNotes) ? ["Khách có trẻ em: đang tính mọi khách như người lớn, chỉnh số Trẻ em / Em bé trong báo giá theo tuổi"] : [];
  /** Ngày chép từ tour mẫu mà AI sửa câu chữ cho hợp khách này */
  let changed: number[] = [];
  /** Tên và lời mở đầu của tour mẫu có khi khác số ngày, nơi đi của chuyến này ("15-Day … Hue" cho tour 7 ngày) */
  let title = base?.tour.name ?? input.title, intro = base?.tour.introEn ?? input.introEn;
  // Khách có yêu cầu riêng thì ngày chép về hay lệch (tour ghép ↔ tour riêng, giờ bay…): sửa luôn cùng lượt soạn ngày trống
  if (blank.length || r.customerNotes?.trim()) {
    const model = aiModelFor(d.settings, "quotePlan");
    const w = await writeDays(daysText({ r, people, ages, cities, days, blank, title, intro }), model).catch((err) => {
      // Không có ngày trống thì chương trình vẫn dùng được: để sales tự sửa câu chữ
      if (blank.length || !(err instanceof ScanError)) throw err;
      questions.push("AI chưa rà được câu chữ của ngày chép từ tour mẫu, đọc lại giúp");
      return { days: [], programTitle: null, intro: null, usage: { input: 0, output: 0 } };
    });
    title = w.programTitle?.trim().slice(0, 300) || title;
    intro = w.intro?.trim().slice(0, 4000) || intro;
    const by = new Map(w.days.filter((x) => x.title.trim() && x.content.trim()).map((x) => [x.dayNo, x]));
    changed = days.filter((x) => by.has(x.dayNo) && !blank.includes(x.dayNo)).map((x) => x.dayNo);
    await audit(user.id, "quote", quoteId, "quote_ai_days", { model, ...w.usage, days: blank, changed });
    days = days.map((x) => {
      const n = by.get(x.dayNo);
      if (!n) return x;
      const text = { title: n.title.trim().slice(0, 300), meals: normMeals(n.meals.slice(0, 50)), descriptionEn: n.content.trim().slice(0, 8000) };
      const city = x.dayNo < days.length ? cities.find((y) => y.code.toLowerCase() === n.cityCode?.trim().toLowerCase()) : undefined;
      // Ngày chép từ tour: nơi nghỉ đi theo khách sạn đã chép, chỉ đổi chữ; chưa có (chép từ ngày cuối của tour mẫu) thì điền
      if (!blank.includes(x.dayNo)) return { ...x, ...text, ...(city && !x.cityId ? { cityId: city.id, overnight: city.nameEn } : {}) };
      return { ...x, ...text, cityId: city?.id ?? (x.dayNo < days.length ? x.cityId : null), overnight: city?.nameEn ?? (x.dayNo < days.length ? x.overnight : "") };
    });
    if (blank.length) questions.push(`Ngày ${blank.join(", ")}: nội dung AI tự soạn vì không có trong tour mẫu, đọc lại giúp`);
  }
  if (!days.some((x) => x.cityId || x.destCityIds.length)) throw new Failed("AI chưa lên được chương trình, thử chọn tour mẫu ở Ref package");

  const { blocks: _b, ...rest } = input;
  ok(await saveQuote(quoteId, {
    ...rest, ...people, ...defaultMargins(pax, settings), childPct: info.childPct, days,
    lines: lines.map((l, i) => ({ ...l, sort: i, dayNo: l.dayNo ?? null, productId: l.productId ?? null, perPax: l.perPax ?? null, km: l.km ?? null, note: l.note ?? "", costManual: false })),
    ...(blocks ? { blocks } : {}),
    title, introEn: intro,
  } as Parameters<typeof saveQuote>[1]));
  if (base && !r.tourProductId) await setRequestTourFromQuote(quoteId, base.tour.id);
  const note = res.note ? [res.note] : [], edited = changed.length ? [`Ngày ${changed.join(", ")}: AI sửa câu chữ của tour mẫu cho hợp yêu cầu khách`] : [];
  // Khách không có yêu cầu gì: AI không được hỏi, câu này chỉ là lưu ý
  return r.customerNotes?.trim() ? { questions: [...note, ...questions], assumptions: edited } : { questions, assumptions: note };
}

/** Cảnh báo làm tổng thấp hơn thật: dịch vụ 0đ, đêm chưa có khách sạn */
const LACKS = /^CHƯA CÓ GIÁ|^Còn thiếu: .*khách sạn/;
export async function quoteLacks(user: User, quoteId: string): Promise<boolean> {
  const { c, e } = await editable(user, quoteId);
  // Bản đã khoá thì giá đã báo khách, không xét lại
  return e.editable && (await planServices(c, await citiesData(), { quoteId })).summary.notes.some((x) => LACKS.test(x));
}

/** Bước 2: AI tính giá trên bản nháp vừa dựng, được đổi mọi dòng, rồi lưu */
async function priceProgramOf(user: User, r: Lead, quoteId: string) {
  const { d, e } = await editable(user, quoteId);
  const { input } = e;
  const start = { adults: input.adults, children: input.children, infants: input.infants, startDate: input.startDate, days: input.days, lines: input.lines };
  const res = await priceDraft({ user, quoteId, request: r.customerNotes, settings: d.settings, start, free: true });
  if ("error" in res) throw new Failed(res.error);
  // Chạy lại một lượt không thêm gì: phụ thu phòng đơn, số lượng tự tính, cảnh báo theo dòng cuối cùng
  const now = await editable(user, quoteId);
  // Vé bay nội địa danh mục không có giá: để ngoài báo giá và nói rõ chưa gồm, không để một dòng 0đ chặn cả giá tour
  const lines = (res.lines as QuoteEditInput["lines"]).filter((l) => l.category !== "FLIGHT" || l.unitCost > 0), noFare = lines.length < res.lines!.length;
  const cut = await dropExtras(user, r, quoteId, input, lines, res.extras ?? [], d.settings);
  const cities = await citiesData(), city = (id: string) => cities.find((x) => x.id === id), inCity = new Map(d.products.map((p) => [p.id, p.cityIds ?? []]));
  const night = nightsByHotel(cut.days, cut.lines, (id) => inCity.get(id) ?? []), movedAt = new Map(night.moved.map((x) => [x.dayNo, x.to]));
  const days = night.days.map((x) => (movedAt.has(x.dayNo) ? { ...x, overnight: city(movedAt.get(x.dayNo)!)?.nameEn ?? "" } : x));
  const done = await planServices({ ...now.c, draft: { ...start, days, lines: cut.lines } }, cities, { quoteId, ...(cut.title ? { title: cut.title } : {}), ...(cut.intro ? { intro: cut.intro } : {}) });
  ok(await saveQuote(quoteId, done.input as Parameters<typeof saveQuote>[1]));
  const { notes } = done.summary;
  const incomplete = res.out.partial === true || notes.some((x) => LACKS.test(x));
  return {
    incomplete, assumptions: [...night.moved.filter((x) => x.from).map((x) => `Đêm ngày ${x.dayNo}: nơi nghỉ đổi từ ${city(x.from!)?.nameVi} sang ${city(x.to)?.nameVi} theo khách sạn đang tính giá`), ...res.out.assumptions],
    questions: [...(noFare ? ["Vé máy bay nội địa chưa có trong giá, tin ghi là chưa gồm: khách tự mua hay cộng vào?"] : []), ...(res.out.partial ? ["AI hết giờ khi đang tính giá, dịch vụ có thể chưa đủ"] : []), ...notes.filter((x) => LACKS.test(x) || x.startsWith("Còn thiếu: ")).map((x) => x.replace(/ — báo người dùng.*$/, "")), ...cut.questions, ...res.out.questions, ...res.out.notes],
  };
}

/**
 * Hoạt động phụ chưa có giá mà khách không yêu cầu: bỏ cả dòng giá lẫn câu chữ trong chương trình, báo sales.
 * Không sửa được câu chữ thì giữ nguyên cả hai — chương trình không được hứa thứ chưa tính tiền.
 */
async function dropExtras(user: User, r: Lead, quoteId: string, input: QuoteEditInput, lines: QuoteEditInput["lines"], names: string[], settings: Parameters<typeof aiModelFor>[0]) {
  const keep = { days: input.days, lines, questions: [] as string[], title: undefined as string | undefined, intro: undefined as string | undefined };
  const drop = droppableExtras(lines, names);
  if (!drop.length) return keep;
  const at = new Set(drop.map((l) => l.dayNo!)), leftOut = drop.map((l) => `Day ${l.dayNo}: ${l.name}`), model = aiModelFor(settings, "quotePlan");
  try {
    const w = await writeDays(daysText({ r, people: input, ages: agesInNotes(r.customerNotes), cities: await citiesData(), days: input.days, title: input.title, intro: input.introEn, leftOut }), model);
    await audit(user.id, "quote", quoteId, "quote_ai_days", { model, ...w.usage, leftOut });
    const by = new Map(w.days.filter((x) => at.has(x.dayNo) && x.title.trim() && x.content.trim()).map((x) => [x.dayNo, x]));
    if (by.size < at.size) return keep;
    return {
      days: input.days.map((x) => { const n = by.get(x.dayNo); return n ? { ...x, title: n.title.trim().slice(0, 300), descriptionEn: n.content.trim().slice(0, 8000) } : x; }),
      lines: lines.filter((l) => !drop.includes(l)),
      title: w.programTitle?.trim().slice(0, 300), intro: w.intro?.trim().slice(0, 4000),
      questions: [`Đã bỏ khỏi chương trình vì chưa có giá và khách không yêu cầu: ${drop.map((l) => `${l.name} (ngày ${l.dayNo})`).join("; ")}. Muốn bán thì thêm lại và nhập giá`],
    };
  } catch (err) {
    if (err instanceof ScanError) return keep;
    throw err;
  }
}

export function priceOf(q: Quote, lines: QuoteLine[]): AiQuotePrice {
  const t = quoteTotals(q, lines);
  return { currency: t.per.currency, adult: t.per.total, ...(q.children ? { child: t.child.total } : {}), total: t.clientTotal };
}

const NOT_INCLUDED: [string, string][] = [["FLIGHT", "international flights"], ["EVISA", "visa"], ["INSURANCE", "travel insurance"], ["TIPS", "tips"]];

/** Bước 3: tin báo giá. Comment công khai thì không soạn — không đưa giá ra ngoài */
export async function message(user: User, r: Lead, quoteId: string, conversationId: string | undefined, incomplete?: boolean, previous?: AiQuoteOut): Promise<AiQuoteOut> {
  const d = await withQuotes(await dbWithCatalog(), [quoteId]);
  const q = d.quotes.find((x) => x.id === quoteId)!, lines = d.quoteLines.filter((x) => x.quoteId === quoteId), days = d.quoteDays.filter((x) => x.quoteId === quoteId).sort((a, b) => a.dayNo - b.dayNo);
  const price = priceOf(q, lines);
  const [conv] = conversationId ? await chatConversations({ ids: [conversationId] }) : [];
  if (conv?.type === "COMMENT") return { price };
  const thread = conv ? currentThread(conv.messages) : [], chat = leadTranscript(thread, 6000);
  const cities = await citiesData(), city = (id?: string) => cities.find((x) => x.id === id)?.nameEn;
  const money = (n: number) => (price.currency === "USD" ? `USD ${n.toLocaleString("en-US")}` : `VND ${n.toLocaleString("en-US")}`);
  const products = new Map(d.products.map((p) => [p.id, p])), stars = new Map(d.suppliers.map((x) => [x.id, x.star]));
  const star = (l: QuoteLine) => { const n = stars.get(products.get(l.productId ?? "")?.supplierId ?? ""); return n ? ` (${n}-star)` : ""; };
  const rooms = lines.filter((l) => l.category === "HOTEL" || l.category === "CRUISE").sort((a, b) => (a.dayNo ?? 0) - (b.dayNo ?? 0));
  const has = (c: string) => lines.some((l) => l.category === c);
  const text = [
    "<quote>",
    `Travellers: ${q.adults} adults${q.children ? `, ${q.children} children` : ""}${q.infants ? `, ${q.infants} infants` : ""}`,
    `Arrival: ${q.startDate}, ${days.length} days`,
    `Program: ${q.title ?? ""}`,
    ...days.map((x) => `Day ${x.dayNo}: ${x.title ?? ""}${x.cityId ? ` (night in ${city(x.cityId)})` : ""}${x.meals ? ` [meals ${x.meals}]` : ""}`),
    incomplete ? "Price: not ready" : `Price: ${[`${money(price.adult)} per adult`, price.child !== undefined ? `${money(price.child)} per child` : "", `${money(price.total)} total for the group`].filter(Boolean).join(", ")}`,
    `Hotels and cruises: ${rooms.map((l) => `${l.name}${star(l)}, ${Math.max(1, Math.round(l.times ?? 1))} night(s)`).join("; ") || "none"}`,
    `Included: ${lines.filter((l) => !["HOTEL", "CRUISE", "SURCHARGE"].includes(l.category) && l.unitCost > 0).map((l) => l.name).join("; ").slice(0, 2500)}`,
    `Not included: ${NOT_INCLUDED.filter(([c]) => !has(c)).map(([c, x]) => (c === "FLIGHT" && days.some((y) => y.dayNo > 1 && y.dayNo < days.length && /\b(fly|flight)\b/i.test(y.title ?? "")) ? "international and domestic flights" : x)).join(", ") || "drinks and personal expenses"}`,
    `Contact: ${r.phone || r.email || contactInChat(chat) ? "known" : "missing"}`,
    "</quote>",
    chat ? `<chat>\n${chat}\n</chat>` : `<customer_request>\n${maskContacts(r.customerNotes)?.slice(0, 3000) ?? ""}\n</customer_request>`,
    // Giá đã đổi thì không đưa tin cũ: tránh AI chép lại số tiền cũ
    ...(previous?.draft && !incomplete && samePrice(previous.price, price) ? [`<previous_draft>\n${previous.draft}\n</previous_draft>`] : []),
  ].join("\n");
  const model = aiModelFor(d.settings, "reply");
  const { reply, usage } = await draftQuoteMessage(text, model);
  const draft = cleanDraft(reply).slice(0, 1800);
  if (!draft) throw new Failed("AI chưa soạn được tin");
  await audit(user.id, "quote", quoteId, "quote_ai_message", { model, ...usage });
  return { draft, price };
}

async function notify(run: AiQuoteRun, r: Lead, quoteId: string, questions: number) {
  const q = (await withQuotes(await db(), [quoteId])).quotes.find((x) => x.id === quoteId);
  await insertRow((await sql()).query, "notification", {
    userId: run.userId, kind: "SYSTEM", requestId: r.id,
    text: `Báo giá RV${q?.revision ?? ""} cho ${r.customerName} đã xong${questions ? `, ${questions} câu cần trả lời` : ""}`,
    link: run.conversationId ? chatLink(run.conversationId) : leadUrl(r, "quotes"),
  });
}
