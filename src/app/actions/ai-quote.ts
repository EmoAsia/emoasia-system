"use server";

import { after } from "next/server";
import { closeStaleRuns, latestRun, message, priceOf, quoteLacks, runAiQuote, runById, type AiQuoteRun } from "@/lib/data/ai-quote";
import { audit, db, withQuotes } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { citiesData } from "@/lib/data/cities";
import { hasClaudeKey } from "@/lib/ai/scan";
import { requestOrigin } from "@/lib/auth/origin";
import { quotesOn } from "@/lib/data/features";
import { agesInNotes, missingForQuote, samePrice, splitGuests, type AiQuotePrice, type AiQuoteStatus } from "@/lib/domain/ai-quote";
import { addDays, fmtDate } from "@/lib/domain/dates";
import { partyBrief } from "@/lib/domain/guests";
import { aiQuoteEnabled } from "@/lib/features";
import { ScanError } from "@/lib/ai/scan";
import { canEditQuotes, canViewQuotes } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { quoteHref } from "@/lib/trip-nav";
import { sendChatReply } from "./chat";
import { sendQuote, shareQuote } from "./quotes";

/** Mỗi lần chạy là 3–4 lượt gọi AI (khoảng 0,15 USD) */
const DAILY_LIMIT = 40;

export interface AiQuoteView {
  id: string; status: AiQuoteStatus; step: number; error?: string;
  /** Bản nháp đã tạo (có từ bước 1); bị xoá thì không còn */
  quote?: {
    /** "4 khách · 24/04 – 27/04/2027 · 4 ngày": để thấy ngay AI đọc đúng số khách, ngày đi chưa */
    trip: string;
    id: string; revision: number; href: string; draft: boolean; price?: AiQuotePrice; cost: number; marginLand: number;
    days: { dayNo: number; title: string; city?: string }[];
  };
  questions: string[]; assumptions: string[];
  /** Tin nháp chưa gửi */
  message?: string;
  /** Chưa đủ giá nên tin không ghi số tiền */
  incomplete?: boolean;
  /** Báo giá đã đổi giá sau khi soạn tin */
  stale?: boolean;
  conversationId?: string;
}

async function mine(requestId: string, edit: boolean) {
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) return { error: "Request không hợp lệ" } as const;
  const d = await db();
  const r = d.requests.find((x) => x.id === requestId);
  if (!r) return { error: "Không tìm thấy request" } as const;
  if (edit ? !canEditQuotes(user, r) : !canViewQuotes(user, r)) return { error: "Bạn không có quyền với báo giá của request này" } as const;
  return { user, d, r } as const;
}

/**
 * Bắt đầu báo giá trọn chuỗi cho request (docs/AI.md). Trả lời ngay; phần AI chạy tiếp trên server nên sales mở khách khác được.
 * Kiểm đủ ngày đến, số khách, số ngày trước: thiếu thì AI chỉ có thể đoán.
 */
export async function startAiQuote(requestId: string, o: { conversationId?: string; childAges?: number[] } = {}): Promise<{ error?: string; ok?: boolean }> {
  const m = await mine(requestId, true);
  if ("error" in m) return { error: m.error };
  const { user, d, r } = m;
  if (!(await quotesOn())) return { error: "Báo giá đang tắt" };
  if (!aiQuoteEnabled(d.settings)) return { error: "Báo giá trọn chuỗi bằng AI đang tắt (Quản trị › Tính năng)" };
  if (!hasClaudeKey()) return { error: "Chưa có khoá Claude API (Quản trị › Tích hợp)" };
  if (r.bookingId) return { error: "Request đã có booking, soạn chương trình ở booking" };
  const missing = missingForQuote(r);
  if (missing.length) return { error: `Chưa báo giá được, thiếu ${missing.join(", ")}` };
  const ages = (o.childAges ?? agesInNotes(r.customerNotes)).filter((x) => Number.isInteger(x) && x >= 0 && x <= 17).slice(0, 30);
  if (!splitGuests(r.pax!, ages, d.settings.childFrom, d.settings.adultFrom)) return { error: "Số khách (gồm cả trẻ em) phải nhiều hơn số trẻ" };
  const s = await sql();
  const [{ n }] = await s.query<{ n: number }>("SELECT count(*)::int AS n FROM app.ai_quote_run WHERE user_id = $1::uuid AND created_at > now() - interval '1 day'", [user.id]);
  if (n >= DAILY_LIMIT) return { error: `Đã dùng hết ${DAILY_LIMIT} lượt báo giá bằng AI trong 24 giờ, thử lại sau` };
  await closeStaleRuns(requestId);
  // Chỉ gắn hội thoại đang thuộc request này
  const [chat] = o.conversationId ? await s.query<{ id: string }>("SELECT id FROM app.chat_conversation WHERE id = $1::uuid AND request_id = $2::uuid", [o.conversationId, requestId])
    : await s.query<{ id: string }>("SELECT id FROM app.chat_conversation WHERE request_id = $1::uuid AND type = 'INBOX' ORDER BY last_customer_message_at DESC NULLS LAST LIMIT 1", [requestId]);
  const [run] = await s.query<{ id: string }>(
    "INSERT INTO app.ai_quote_run (request_id, conversation_id, user_id, child_ages) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::int[]) ON CONFLICT DO NOTHING RETURNING id",
    [requestId, chat?.id ?? null, user.id, `{${ages.join(",")}}`],
  );
  if (!run) return { error: "Request này đang được báo giá bằng AI" };
  await audit(user.id, "request", requestId, "ai_quote.start", { runId: run.id });
  after(() => runAiQuote(run.id));
  return { ok: true };
}

const tripLine = (q: { adults: number; children: number; infants?: number; startDate?: string }, days: number) =>
  [partyBrief(q), q.startDate && days > 1 ? `${fmtDate(q.startDate)} – ${fmtDate(addDays(q.startDate, days - 1))}` : fmtDate(q.startDate), days ? `${days} ngày` : ""].filter((x) => x && x !== "—").join(" · ");

async function view(run: AiQuoteRun): Promise<AiQuoteView> {
  const d = await withQuotes(await db(), [run.quoteId]);
  const q = d.quotes.find((x) => x.id === run.quoteId);
  const lines = d.quoteLines.filter((x) => x.quoteId === q?.id), cities = await citiesData();
  const price = q && run.step > 2 ? priceOf(q, lines) : undefined;
  return {
    id: run.id, status: run.status, step: run.step, error: run.error,
    quote: q && {
      trip: tripLine(q, d.quoteDays.filter((x) => x.quoteId === q.id).length),
      id: q.id, revision: q.revision, href: quoteHref(q), draft: q.status === "DRAFT", price, cost: q.totalCost, marginLand: q.marginLand,
      days: d.quoteDays.filter((x) => x.quoteId === q.id).sort((a, b) => a.dayNo - b.dayNo).map((x, i, all) => ({ dayNo: x.dayNo, title: x.title ?? "", city: i < all.length - 1 ? cities.find((c) => c.id === x.cityId)?.nameVi : undefined })),
    },
    questions: run.out.questions ?? [], assumptions: run.out.assumptions ?? [],
    message: q && run.status === "DONE" && !run.sentAt ? run.out.draft : undefined,
    incomplete: run.out.incomplete, conversationId: run.conversationId ?? undefined,
    stale: run.status === "DONE" && !!run.out.price && !samePrice(price, run.out.price),
  };
}

/** Lần chạy mới nhất của request, đọc lại vài giây một lần khi đang chạy */
export async function aiQuoteStatus(requestId: string): Promise<{ error?: string; run?: AiQuoteView }> {
  const m = await mine(requestId, false);
  if ("error" in m) return { error: m.error };
  const run = await latestRun(requestId);
  return run ? { run: await view(run) } : {};
}

async function editRun(runId: string) {
  await requireUser();
  const run = /^[0-9a-f-]{36}$/i.test(runId) ? await runById(runId) : undefined;
  if (!run) return { error: "Không tìm thấy lần báo giá này" } as const;
  const m = await mine(run.requestId, true);
  return "error" in m ? ({ error: m.error } as const) : ({ ...m, run } as const);
}

/** Dừng: phần đã lưu vào bản nháp vẫn còn */
export async function stopAiQuote(runId: string): Promise<{ error?: string; ok?: boolean }> {
  const m = await editRun(runId);
  if ("error" in m) return { error: m.error };
  await (await sql()).query("UPDATE app.ai_quote_run SET status = 'STOPPED', updated_at = now() WHERE id = $1::uuid AND status = 'RUNNING'", [runId]);
  return { ok: true };
}

/** Soạn lại tin theo giá đang có của báo giá: sales vừa sửa báo giá, hoặc muốn cách viết khác */
export async function redraftAiQuote(runId: string): Promise<{ error?: string; run?: AiQuoteView }> {
  const m = await editRun(runId);
  if ("error" in m) return { error: m.error };
  const { user, r, run } = m;
  if (run.status !== "DONE" || !run.quoteId) return { error: "Báo giá chưa xong" };
  try {
    const incomplete = await quoteLacks(user, run.quoteId);
    const out = await message(user, r, run.quoteId, run.conversationId, incomplete, run.out);
    await (await sql()).query(`UPDATE app.ai_quote_run SET "out" = "out" || $2::jsonb, sent_at = NULL, updated_at = now() WHERE id = $1::uuid`, [runId, JSON.stringify({ ...out, incomplete })]);
    return { run: await view((await runById(runId))!) };
  } catch (e) {
    if (e instanceof ScanError) return { error: e.message };
    throw e;
  }
}

/**
 * Gửi tin báo giá: `lock` = kèm link chương trình và khoá bản như nút "Gửi báo giá". `via`: gửi qua Pancake từ app, hoặc chỉ trả chữ để sales chép
 * (khi tắt Gửi tin từ app). Gửi được tin rồi mới khoá bản: Pancake từ chối tin (quá 24 giờ) thì báo giá không bị ghi là đã gửi.
 */
export async function sendAiQuote(runId: string, text: string, o: { lock: boolean; via: "PANCAKE" | "COPY" }): Promise<{ error?: string; ok?: boolean; text?: string; notice?: string }> {
  const m = await editRun(runId);
  if ("error" in m) return { error: m.error };
  const { run } = m;
  let body = text.trim();
  if (!body) return { error: "Tin trống" };
  if (!run.quoteId || run.status !== "DONE") return { error: "Báo giá chưa xong" };
  const q = (await withQuotes(await db(), [run.quoteId])).quotes.find((x) => x.id === run.quoteId);
  if (!q) return { error: "Báo giá này đã bị xoá" };
  if (o.lock) {
    if (run.out.incomplete) return { error: "Báo giá chưa đủ giá: bổ sung rồi bấm Soạn lại tin" };
    if (q.status !== "DRAFT" && q.status !== "SENT") return { error: `RV${q.revision} đã đóng, tạo revision mới để gửi` };
    if (q.status === "DRAFT" && !(q.pricePerPax > 0)) return { error: "Giá / khách đang là 0, mở báo giá để kiểm lại" };
    const shared = await shareQuote(q.id);
    if (!("token" in shared) || !shared.token) return { error: shared.error ?? "Chưa tạo được link chương trình" };
    const url = `${await requestOrigin()}/p/${shared.token}`;
    if (!body.includes(url)) body = `${body}\n\n${url}`;
  }
  if (o.via === "PANCAKE") {
    if (!run.conversationId) return { error: "Request này chưa gắn hội thoại Pancake" };
    const sent = await sendChatReply(run.conversationId, body);
    if (sent.error) return { error: sent.error };
  }
  // Chép để dán sang Pancake thì chưa chắc đã gửi: giữ tin lại
  if (o.via === "PANCAKE") await (await sql()).query("UPDATE app.ai_quote_run SET sent_at = now(), updated_at = now() WHERE id = $1::uuid", [runId]);
  const locked = o.lock && q.status === "DRAFT" ? await sendQuote(q.id) : undefined;
  return { ok: true, text: body, notice: locked?.error ? `Chưa khoá được RV${q.revision}: ${locked.error}` : undefined };
}
