"use server";

import { z } from "zod/v4";
import { audit, db, withQuotes } from "@/lib/data/repo";
import { priceDraft, type ServiceAiOut } from "@/lib/data/ai-pricing";
import { sql } from "@/lib/data/sql";
import { citiesData } from "@/lib/data/cities";
import { quotesOn } from "@/lib/data/features";
import { toursData } from "@/lib/data/tours";
import { planKey, planQuote } from "@/lib/ai/quote-plan";
import { aiModelFor } from "@/lib/domain/ai-models";
import { ScanError, hasClaudeKey } from "@/lib/ai/scan";
import { daySights, planWithoutAi, quoteAiInput, readQuotePlan } from "@/lib/domain/quote-ai";
import { PRODUCT_CATEGORIES, UNITS } from "@/lib/domain/catalog";
import { quoteTrip } from "@/lib/domain/quote-owner";
import type { PlanDay } from "@/lib/domain/tour-compose";
import { aiAssistEnabled } from "@/lib/features";
import { maskContacts } from "@/lib/mcp/mask";
import { canEditBookingQuotes, canEditQuotes, canViewTours } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/** Số lần gọi AI thật (không tính lần dùng lại kết quả cũ) mỗi người trong 24 giờ */
const DAILY_LIMIT = 100;

export type QuoteAiResult = { error?: string; plan?: PlanDay[]; baseTourId?: string; note?: string; cached?: boolean };

/**
 * Nút "AI lên chương trình" ở màn soạn báo giá: AI đọc yêu cầu khách + chương trình đang soạn + tour mẫu rút gọn,
 * trả về kế hoạch ghép ngày. Không ghi gì vào báo giá — màn soạn dựng chương trình bằng cách chép ngày + dịch vụ của tour mẫu,
 * người dùng xem lại (có Hoàn tác) và bản nháp tự lưu như khi sửa tay. Cùng dữ liệu đầu vào → dùng kết quả cũ, không gọi API.
 */
export async function aiPlanQuote(
  quoteId: string,
  input0: { adults: number; children: number; days: { dayNo: number; title?: string; cityId?: string }[] },
): Promise<QuoteAiResult> {
  const e = await editableQuote(quoteId);
  if ("error" in e) return { error: e.error };
  const { user, r, b, settings } = e;
  const [cities, t] = await Promise.all([citiesData(), toursData()]);
  const cityName = new Map(cities.map((c) => [c.id, c.nameVi || c.nameEn]));
  const tours = t.tours
    .filter((x) => x.active)
    .map((x) => ({
      id: x.id, code: x.code, name: x.name, durationDays: x.durationDays,
      days: t.days.filter((y) => y.tourProductId === x.id).sort((a, c) => a.dayNo - c.dayNo).map((y) => ({ dayNo: y.dayNo, title: y.title, city: y.cityId ? cityName.get(y.cityId) : undefined, sights: daySights(y.title, y.descriptionEn) })),
    }));
  const input = {
    adults: Math.max(0, Math.round(input0.adults || 0)),
    children: Math.max(0, Math.round(input0.children || 0)),
    current: input0.days.slice(0, 60).map((x) => ({ dayNo: x.dayNo, title: x.title?.slice(0, 200), city: x.cityId ? cityName.get(x.cityId) : undefined })),
    trip: {
      pax: r?.pax, paxMax: r?.paxMax, days: r?.days, travelStart: r?.travelStart ?? b?.startDate, travelDateText: r?.travelDateText,
      refPackage: r?.refPackage, refTourId: r?.tourProductId, customerNotes: maskContacts(r?.customerNotes)?.slice(0, 3000),
    },
    tours,
  };
  const direct = planWithoutAi(input);
  if (direct === "nothing") return { error: "Chưa có gì để AI ghép: ghi yêu cầu của khách, số ngày hoặc chọn Ref package ở request trước" };
  if (direct) return { ...direct, note: "Khách chưa có yêu cầu riêng nên lấy nguyên tour ở Ref package" };
  const { text, refs } = quoteAiInput(input);

  // Cùng model, lời dặn và dữ liệu → dùng kết quả lần trước của báo giá này
  const model = aiModelFor(settings, "quotePlan");
  const hash = planKey(text, model, [...refs.values()]);
  const s = await sql();
  const [prev] = await s.query<{ detail: { plan?: PlanDay[]; baseTourId?: string; note?: string } }>(
    "SELECT detail FROM app.audit_log WHERE entity = 'quote' AND entity_id = $1::uuid AND action = 'quote_ai_plan' AND detail->>'hash' = $2 ORDER BY created_at DESC LIMIT 1",
    [quoteId, hash],
  );
  if (prev?.detail?.plan) return { plan: prev.detail.plan, baseTourId: prev.detail.baseTourId, note: prev.detail.note, cached: true };

  const [{ n }] = await s.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM app.audit_log WHERE user_id = $1::uuid AND action = 'quote_ai_plan' AND created_at > now() - interval '1 day'",
    [user.id],
  );
  if (n >= DAILY_LIMIT) return { error: `Đã dùng hết ${DAILY_LIMIT} lượt AI lên chương trình trong 24 giờ, thử lại sau` };

  try {
    const { raw, usage } = await planQuote(text, model);
    const { plan, baseTourId, note } = readQuotePlan(raw, refs, new Map(tours.map((x) => [x.id, x.name])));
    if (!plan.length) return { error: "AI chưa ghép được chương trình từ tour mẫu, thử lại hoặc làm tay" };
    await audit(user.id, "quote", quoteId, "quote_ai_plan", { model, ...usage, hash, plan, baseTourId, note });
    return { plan, baseTourId, note };
  } catch (e) {
    if (e instanceof ScanError) return { error: e.message };
    throw e;
  }
}

/** Bản nháp người dùng sửa được + quyền xem tour mẫu / danh mục — dùng chung 2 nút Dùng AI của báo giá */
async function editableQuote(quoteId: string) {
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(quoteId)) return { error: "Báo giá không hợp lệ" } as const;
  if (!(await quotesOn())) return { error: "Báo giá đang tắt" } as const;
  const core = await db();
  if (!aiAssistEnabled(core.settings)) return { error: "Dùng AI đang tắt (Quản trị › Tính năng)" } as const;
  if (!hasClaudeKey()) return { error: "Chưa có khoá Claude API (Quản trị › Tích hợp)" } as const;
  if (!canViewTours(user)) return { error: "Bạn không xem được danh mục" } as const;
  const d = await withQuotes(core, [quoteId]);
  const q = d.quotes.find((x) => x.id === quoteId);
  if (!q) return { error: "Không tìm thấy báo giá" } as const;
  const { r, b } = quoteTrip(d, q);
  if (q.bookingId ? !b || !canEditBookingQuotes(user, b) : !r || !canEditQuotes(user, r) || !!r.bookingId) return { error: "Bạn không có quyền sửa báo giá này" } as const;
  if (q.status !== "DRAFT") return { error: "Bản này đã gửi khách / đã chốt nên đã khoá" } as const;
  return { user, q, r, b, settings: core.settings } as const;
}

export type ServiceAiResult = { error?: string; cached?: boolean } & Partial<ServiceAiOut>;

const DraftInput = z.object({
  adults: z.number().int().min(1).max(500), children: z.number().int().min(0).max(500), infants: z.number().int().min(0).max(100),
  startDate: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
  days: z.array(z.object({
    dayNo: z.number().int().min(1).max(60), title: z.string().max(500), meals: z.string().max(200), overnight: z.string().max(200), cityId: z.string().max(60).nullable(),
    destCityIds: z.array(z.string().max(60)).max(20), descriptionEn: z.string().max(20_000), imageUrl: z.string().max(20_000),
  })).min(1).max(60),
  lines: z.array(z.object({
    dayNo: z.number().int().min(1).max(60).nullable(), sort: z.number(), productId: z.string().max(60).nullable(), category: z.enum(PRODUCT_CATEGORIES), name: z.string().max(500),
    unit: z.enum(UNITS), unitCost: z.number().min(0), costManual: z.boolean(), quantity: z.number().min(0), times: z.number().min(0), perPax: z.number().nullable(), km: z.number().nullable(), note: z.string().max(2000),
  })).max(500),
});
export type ServiceAiDraft = z.infer<typeof DraftInput>;

/**
 * Nút "AI tính giá": AI đọc chương trình đang soạn (kể cả phần chưa lưu), tự tra khách sạn, chọn dịch vụ, đọc cảnh báo rồi sửa —
 * cùng hàm với tool MCP (`priceSheet`, `planServices`), chạy trên bản nháp tạm trong bộ nhớ.
 * Trả về để màn soạn hiện hộp duyệt; không ghi gì vào báo giá, không đổi dòng sales đã chọn.
 */
export async function aiSuggestServices(quoteId: string, input: ServiceAiDraft): Promise<ServiceAiResult> {
  const e = await editableQuote(quoteId);
  if ("error" in e) return { error: e.error };
  const { user, q, r, settings } = e;
  if (q.pricingMode === "MANUAL") return { error: "Báo giá này nhập giá tay, không tính từ danh mục" };
  const parsed = DraftInput.safeParse(input);
  if (!parsed.success) return { error: "Báo giá có ô chưa hợp lệ, kiểm lại số khách, ngày đến rồi thử lại" };
  const start = parsed.data;
  if (!start.days.some((x) => x.cityId || x.destCityIds.length)) return { error: "Chương trình chưa có nơi nghỉ / điểm đến từng ngày — chọn trước để AI chọn đúng dịch vụ" };
  const res = await priceDraft({ user, quoteId, request: r?.customerNotes, settings, start });
  if ("error" in res) return { error: res.error };
  return { ...res.out, ...(res.cached ? { cached: true } : {}) };
}
