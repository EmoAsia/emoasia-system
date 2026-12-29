"use server";

import { audit, catalogData, db, productGroupIndex, withQuotes } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { citiesData } from "@/lib/data/cities";
import { quotesOn } from "@/lib/data/features";
import { toursData } from "@/lib/data/tours";
import { planKey, planQuote, servicesKey, suggestServices } from "@/lib/ai/quote-plan";
import { aiModelFor } from "@/lib/domain/ai-models";
import { ScanError, hasClaudeKey } from "@/lib/ai/scan";
import { planWithoutAi, quoteAiInput, readQuotePlan } from "@/lib/domain/quote-ai";
import { readServicePlan, serviceAiInput, suggestCatalog, type MissingItem, type ServicePick } from "@/lib/domain/service-suggest";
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
      days: t.days.filter((y) => y.tourProductId === x.id).sort((a, c) => a.dayNo - c.dayNo).map((y) => ({ dayNo: y.dayNo, title: y.title, city: y.cityId ? cityName.get(y.cityId) : undefined })),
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
 * Nút "AI tính giá": AI đọc chương trình đang soạn (không đổi chương trình), chọn dịch vụ trong danh mục rút gọn
 * (`suggestCatalog`: dịch vụ đang hiện ở bảng tick theo thành phố / miền, mỗi tuyến xe một dòng, khách sạn / tàu được nhắc tên hoặc tour mẫu hay dùng).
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
  const [cities, cat, t] = await Promise.all([citiesData(), catalogData(), toursData()]);
  const cityById = new Map(cities.map((c) => [c.id, c]));
  const name = (id?: string) => (id ? cityById.get(id)?.nameVi || cityById.get(id)?.nameEn : undefined);
  const cityIds = new Set(days.flatMap((x) => [x.cityId, ...(x.destCityIds ?? [])]).filter((x): x is string => !!x && cityById.has(x)));
  if (!cityIds.size) return { error: "Chương trình chưa có nơi nghỉ / điểm đến từng ngày — chọn trước để AI chọn đúng dịch vụ" };
  const regions = new Set([...cityIds].map((id) => cityById.get(id)?.region).filter((x): x is NonNullable<typeof x> => !!x));
  // Khách sạn / tàu công ty hay dùng = có trong tour mẫu đang dùng
  const live = new Set(t.tours.filter((x) => x.active).map((x) => x.id));
  const usual = new Map<string, number>();
  for (const l of t.lines) if (l.productId && l.tourProductId && live.has(l.tourProductId) && (l.category === "HOTEL" || l.category === "CRUISE")) usual.set(l.productId, (usual.get(l.productId) ?? 0) + 1);
  const catalog = suggestCatalog({
    groups: new Set(productGroupIndex(cat.products).values()), cityIds, regions, usual, cityName: name,
    pax: Math.max(1, Math.round((input.adults || 0) + (input.children || 0))), rules: settings.vehicleRules,
    programText: days.map((x) => `${x.title ?? ""} ${x.descriptionEn ?? ""}`).join(" "),
  });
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

  const model = aiModelFor(settings, "quoteServices");
  const hash = servicesKey(text, model, [...refs.values()]);
  const s = await sql();
  const [prev] = await s.query<{ detail: { picks?: ServicePick[]; missing?: MissingItem[] } }>(
    "SELECT detail FROM app.audit_log WHERE entity = 'quote' AND entity_id = $1::uuid AND action = 'quote_ai_services' AND detail->>'hash' = $2 ORDER BY created_at DESC LIMIT 1",
    [quoteId, hash],
  );
  if (prev?.detail?.picks) return { picks: prev.detail.picks, missing: prev.detail.missing ?? [], cached: true };
  const [{ n }] = await s.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM app.audit_log WHERE user_id = $1::uuid AND action = 'quote_ai_services' AND created_at > now() - interval '1 day'",
    [user.id],
  );
  if (n >= DAILY_LIMIT) return { error: `Đã dùng hết ${DAILY_LIMIT} lượt AI tính giá trong 24 giờ, thử lại sau` };

  try {
    const { raw, usage } = await suggestServices(text, model);
    const { picks, missing } = readServicePlan(raw, refs, days.length);
    await audit(user.id, "quote", quoteId, "quote_ai_services", { model, ...usage, hash, picks, missing, catalog: catalog.length });
    return { picks, missing };
  } catch (err) {
    if (err instanceof ScanError) return { error: err.message };
    throw err;
  }
}
