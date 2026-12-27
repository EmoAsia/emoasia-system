"use server";

import { createHash } from "node:crypto";
import { audit, catalogData, db, withQuotes } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { citiesData } from "@/lib/data/cities";
import { quotesOn } from "@/lib/data/features";
import { toursData } from "@/lib/data/tours";
import { planQuote, suggestServices } from "@/lib/ai/quote-plan";
import { aiModelFor } from "@/lib/domain/ai-models";
import { ScanError, hasClaudeKey } from "@/lib/ai/scan";
import { todayISO } from "@/lib/domain/dates";
import { quoteAiInput, readQuotePlan } from "@/lib/domain/quote-ai";
import { readServicePlan, serviceAiInput, type MissingItem, type ServicePick } from "@/lib/domain/service-suggest";
import { serviceName } from "@/lib/domain/quote-auto";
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
 * Nút "Dùng AI" ở màn soạn báo giá (tab Chương trình / Tính giá): AI đọc yêu cầu khách + chương trình đang soạn + tour mẫu rút gọn,
 * trả về kế hoạch ghép ngày. Không ghi gì vào báo giá — màn soạn dựng chương trình bằng cách chép ngày + dịch vụ của tour mẫu,
 * người dùng xem lại (có Hoàn tác) và bản nháp tự lưu như khi sửa tay. Cùng dữ liệu đầu vào → dùng kết quả cũ, không gọi API.
 */
export async function aiPlanQuote(
  quoteId: string,
  input: { adults: number; children: number; days: { dayNo: number; title?: string; cityId?: string }[] },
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
      days: t.days.filter((y) => y.tourProductId === x.id).sort((a, c) => a.dayNo - c.dayNo).map((y) => ({ dayNo: y.dayNo, title: y.title, city: y.cityId ? cityName.get(y.cityId) : undefined })),
    }));
  const today = todayISO();
  const { text, refs } = quoteAiInput({
    today,
    adults: Math.max(0, Math.round(input.adults || 0)),
    children: Math.max(0, Math.round(input.children || 0)),
    current: input.days.slice(0, 60).map((x) => ({ dayNo: x.dayNo, title: x.title?.slice(0, 200), city: x.cityId ? cityName.get(x.cityId) : undefined })),
    trip: {
      pax: r?.pax, paxMax: r?.paxMax, days: r?.days, travelStart: r?.travelStart ?? b?.startDate, travelDateText: r?.travelDateText,
      refPackage: r?.refPackage, refTourId: r?.tourProductId, customerNotes: maskContacts(r?.customerNotes)?.slice(0, 3000),
    },
    tours,
  });

  // Cùng chữ gửi đi (yêu cầu, chương trình, tour mẫu) → dùng kết quả lần trước của báo giá này
  const hash = createHash("sha256").update(text).digest("hex").slice(0, 32);
  const s = await sql();
  const [prev] = await s.query<{ detail: { hash?: string; plan?: PlanDay[]; baseTourId?: string; note?: string } }>(
    "SELECT detail FROM app.audit_log WHERE entity = 'quote' AND entity_id = $1::uuid AND action = 'quote_ai_plan' ORDER BY created_at DESC LIMIT 1",
    [quoteId],
  );
  if (prev?.detail?.hash === hash && prev.detail.plan) return { plan: prev.detail.plan, baseTourId: prev.detail.baseTourId, note: prev.detail.note, cached: true };

  const [{ n }] = await s.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM app.audit_log WHERE user_id = $1::uuid AND action = 'quote_ai_plan' AND created_at > now() - interval '1 day'",
    [user.id],
  );
  if (n >= DAILY_LIMIT) return { error: `Đã dùng hết ${DAILY_LIMIT} lượt Dùng AI ở báo giá trong 24 giờ, thử lại sau` };

  try {
    const model = aiModelFor(settings, "quotePlan");
    const { raw, usage } = await planQuote(text, model);
    const { plan, baseTourId, note } = readQuotePlan(raw, refs);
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

export type ServiceAiResult = { error?: string; picks?: ServicePick[]; missing?: MissingItem[]; cached?: boolean };

/**
 * Nút "Dùng AI" ở tab Tính giá: AI đọc chương trình đang soạn (không đổi chương trình), chọn dịch vụ trong danh mục —
 * chỉ dịch vụ đang hiện ở bảng tick (có thứ tự sheet), thuộc thành phố / miền của chương trình hoặc dùng toàn quốc.
 * Trả về để màn soạn hiện hộp duyệt; không ghi gì vào báo giá.
 */
export async function aiSuggestServices(
  quoteId: string,
  input: {
    adults: number;
    children: number;
    days: { dayNo: number; title?: string; cityId?: string; destCityIds?: string[]; meals?: string; descriptionEn?: string }[];
    lines: { productId?: string | null; dayNo?: number | null; name: string }[];
  },
): Promise<ServiceAiResult> {
  const e = await editableQuote(quoteId);
  if ("error" in e) return { error: e.error };
  const { user, settings } = e;
  const days = input.days.slice(0, 60);
  const [cities, cat] = await Promise.all([citiesData(), catalogData()]);
  const cityById = new Map(cities.map((c) => [c.id, c]));
  const name = (id?: string) => (id ? cityById.get(id)?.nameVi || cityById.get(id)?.nameEn : undefined);
  const cityIds = new Set(days.flatMap((x) => [x.cityId, ...(x.destCityIds ?? [])]).filter((x): x is string => !!x && cityById.has(x)));
  if (!cityIds.size) return { error: "Chương trình chưa có nơi nghỉ / điểm đến từng ngày — chọn trước để AI chọn đúng dịch vụ" };
  const regions = new Set([...cityIds].map((id) => cityById.get(id)?.region).filter(Boolean));
  const catalog = cat.products
    .filter((p) => p.active && p.quoteSort != null && (p.cityIds?.length ? p.cityIds.some((c) => cityIds.has(c)) : !p.region || regions.has(p.region)))
    .sort((a, c) => a.category.localeCompare(c.category) || (a.quoteSort ?? 0) - (c.quoteSort ?? 0))
    .slice(0, 600)
    .map((p) => ({ id: p.id, category: p.category, name: serviceName(p), cities: (p.cityIds ?? []).map((c) => name(c)).filter((x): x is string => !!x) }));
  const { text, refs } = serviceAiInput({
    adults: Math.max(0, Math.round(input.adults || 0)),
    children: Math.max(0, Math.round(input.children || 0)),
    days: days.map((x) => ({
      dayNo: x.dayNo, title: x.title, city: name(x.cityId), dest: (x.destCityIds ?? []).map((c) => name(c)).filter((y): y is string => !!y),
      meals: x.meals, content: maskContacts(x.descriptionEn),
    })),
    current: input.lines.slice(0, 300).map((l) => ({ dayNo: l.dayNo ?? null, name: l.name })),
    catalog,
  });

  const hash = createHash("sha256").update(text).digest("hex").slice(0, 32);
  const s = await sql();
  const [prev] = await s.query<{ detail: { hash?: string; picks?: ServicePick[]; missing?: MissingItem[] } }>(
    "SELECT detail FROM app.audit_log WHERE entity = 'quote' AND entity_id = $1::uuid AND action = 'quote_ai_services' ORDER BY created_at DESC LIMIT 1",
    [quoteId],
  );
  if (prev?.detail?.hash === hash && prev.detail.picks) return { picks: prev.detail.picks, missing: prev.detail.missing ?? [], cached: true };
  const [{ n }] = await s.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM app.audit_log WHERE user_id = $1::uuid AND action = 'quote_ai_services' AND created_at > now() - interval '1 day'",
    [user.id],
  );
  if (n >= DAILY_LIMIT) return { error: `Đã dùng hết ${DAILY_LIMIT} lượt Dùng AI ở tab Tính giá trong 24 giờ, thử lại sau` };

  try {
    const model = aiModelFor(settings, "quoteServices");
    const { raw, usage } = await suggestServices(text, model);
    const { picks, missing } = readServicePlan(raw, refs, days.length);
    await audit(user.id, "quote", quoteId, "quote_ai_services", { model, ...usage, hash, picks, missing, catalog: catalog.length });
    return { picks, missing };
  } catch (err) {
    if (err instanceof ScanError) return { error: err.message };
    throw err;
  }
}
