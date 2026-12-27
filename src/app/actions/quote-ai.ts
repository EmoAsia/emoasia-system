"use server";

import { createHash } from "node:crypto";
import { audit, db, withQuotes } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { citiesData } from "@/lib/data/cities";
import { quotesOn } from "@/lib/data/features";
import { toursData } from "@/lib/data/tours";
import { planQuote, quoteAiModel } from "@/lib/ai/quote-plan";
import { ScanError, hasClaudeKey } from "@/lib/ai/scan";
import { todayISO } from "@/lib/domain/dates";
import { quoteAiInput, readQuotePlan } from "@/lib/domain/quote-ai";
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
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(quoteId)) return { error: "Báo giá không hợp lệ" };
  if (!(await quotesOn())) return { error: "Báo giá đang tắt" };
  const core = await db();
  if (!aiAssistEnabled(core.settings)) return { error: "Dùng AI đang tắt (Quản trị › Tính năng)" };
  if (!hasClaudeKey()) return { error: "Chưa có khoá Claude API (Quản trị › Tích hợp)" };
  if (!canViewTours(user)) return { error: "Bạn không xem được tour mẫu" };
  const d = await withQuotes(core, [quoteId]);
  const q = d.quotes.find((x) => x.id === quoteId);
  if (!q) return { error: "Không tìm thấy báo giá" };
  const { r, b } = quoteTrip(d, q);
  if (q.bookingId ? !b || !canEditBookingQuotes(user, b) : !r || !canEditQuotes(user, r) || !!r.bookingId) return { error: "Bạn không có quyền sửa báo giá này" };
  if (q.status !== "DRAFT") return { error: "Bản này đã gửi khách / đã chốt nên đã khoá" };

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
    const { raw, usage } = await planQuote(text);
    const { plan, baseTourId, note } = readQuotePlan(raw, refs);
    if (!plan.length) return { error: "AI chưa ghép được chương trình từ tour mẫu, thử lại hoặc làm tay" };
    await audit(user.id, "quote", quoteId, "quote_ai_plan", { model: quoteAiModel(), ...usage, hash, plan, baseTourId, note });
    return { plan, baseTourId, note };
  } catch (e) {
    if (e instanceof ScanError) return { error: e.message };
    throw e;
  }
}
