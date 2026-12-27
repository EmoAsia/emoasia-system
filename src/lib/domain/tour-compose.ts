import { isNightly, lineDays } from "./tick-grid";
import { linesFromTour, tourDayCount, type TourDay, type TourLine, type TourProduct } from "./tour";
import type { ProductCategory, Unit } from "./catalog";
import type { QuoteDay, QuoteLine } from "./quote";

/** Dòng đặt lại được ngày: dòng báo giá hoặc dòng tour mẫu */
type Placeable = { dayNo?: number | null; category: ProductCategory; unit: Unit; times?: number | null };

/**
 * Nút "Dùng AI" ở tab Chương trình: AI chỉ trả về kế hoạch ghép (ngày nào lấy từ đâu), app dựng chương trình
 * bằng đúng cách chép ngày + dịch vụ của "Chèn từ tour" — AI không viết chữ nào vào chương trình (kể cả tiêu đề),
 * không chọn dịch vụ lẻ, không tính giá.
 * Hàm thuần, test ở tests/tour-compose.test.ts.
 */

/**
 * 1 ngày của chương trình mới: giữ ngày đang có, lấy ngày của tour mẫu, hoặc ngày trống (không tour mẫu nào có — sales tự soạn).
 * Không có bước nào để AI tự viết chữ vào chương trình.
 */
export type PlanDay =
  | { from: "current"; dayNo: number }
  | { from: "tour"; tourId: string; dayNo: number }
  | { from: "blank" };

export interface ComposeTour {
  tour: Pick<TourProduct, "id" | "name" | "durationDays">;
  days: TourDay[];
  lines: TourLine[];
}

type BuildOpts = Parameters<typeof linesFromTour>[2];

/** Bỏ bước không hợp lệ (ngày / tour không có), giữ tối đa `max` ngày */
export function cleanPlan(plan: PlanDay[], currentDays: number, tours: ComposeTour[], max: number): PlanDay[] {
  const byId = new Map(tours.map((t) => [t.tour.id, t]));
  return plan
    .filter((p) => {
      if (p.from === "current") return Number.isInteger(p.dayNo) && p.dayNo >= 1 && p.dayNo <= currentDays;
      if (p.from === "tour") {
        const t = byId.get(p.tourId);
        return !!t && Number.isInteger(p.dayNo) && p.dayNo >= 1 && p.dayNo <= tourDayCount(t.tour.durationDays);
      }
      return p.from === "blank";
    })
    .slice(0, max);
}

/** Chuỗi ngày liền nhau lấy từ cùng một nguồn, ngày nguồn tăng dần 1 — khách sạn liền đêm đi theo cả chuỗi */
interface Run { key: string; srcStart: number; srcEnd: number; newStart: number }

function runsOf(plan: PlanDay[]): Run[] {
  const out: Run[] = [];
  plan.forEach((p, i) => {
    if (p.from === "blank") return;
    const key = p.from === "current" ? "current" : `tour:${p.tourId}`;
    const last = out[out.length - 1];
    if (last && last.key === key && last.srcEnd + 1 === p.dayNo && last.newStart + (last.srcEnd - last.srcStart) + 1 === i + 1) last.srcEnd = p.dayNo;
    else out.push({ key, srcStart: p.dayNo, srcEnd: p.dayNo, newStart: i + 1 });
  });
  return out;
}

/** Dòng gắn ngày của nguồn → đặt lại vào chuỗi ngày mới; khách sạn / tàu theo đêm cắt cho vừa chuỗi */
function placeLines<L extends Placeable>(lines: L[], srcDays: number, run: Run): L[] {
  const out: L[] = [];
  for (const l of lines) {
    if (!l.dayNo) continue;
    const covered = lineDays({ dayNo: l.dayNo, category: l.category, unit: l.unit, times: l.times ?? 1 }, srcDays).filter((d) => d >= run.srcStart && d <= run.srcEnd);
    if (!covered.length) continue;
    const dayNo = run.newStart + (Math.min(...covered) - run.srcStart);
    out.push(isNightly(l) ? { ...l, dayNo, times: covered.length } : { ...l, dayNo });
  }
  return out;
}

export interface Composed<L> {
  days: QuoteDay[];
  /** Dòng đang có của báo giá, đã đặt lại ngày (giữ giá sửa tay, key…) */
  kept: L[];
  /** Dòng mới lấy từ tour mẫu, giá từ danh mục theo ngày mới + số khách */
  added: QuoteLine[];
  /** Tour mẫu làm nền (Bao gồm / Không bao gồm, tên, lời mở đầu) khi chương trình đang trống */
  baseTourId?: string;
}

/**
 * Dựng chương trình theo kế hoạch. Dịch vụ Cả tour (nước, tips…): còn giữ ngày cũ nào thì giữ của báo giá,
 * không thì lấy của tour nền.
 */
export function composeProgram<L extends Placeable>(
  plan: PlanDay[],
  current: { days: QuoteDay[]; lines: L[] },
  tours: ComposeTour[],
  o: BuildOpts,
  baseTourId?: string,
): Composed<L> {
  const n = plan.length;
  const byId = new Map(tours.map((t) => [t.tour.id, t]));
  const curDay = new Map(current.days.map((d) => [d.dayNo, d]));
  const days: QuoteDay[] = plan.map((p, i) => {
    const dayNo = i + 1;
    if (p.from === "blank") return { dayNo };
    const src = p.from === "current" ? curDay.get(p.dayNo) : byId.get(p.tourId)?.days.find((x) => x.dayNo === p.dayNo);
    return {
      dayNo, title: src?.title, meals: src?.meals, overnight: src?.overnight, cityId: src?.cityId, destCityIds: src?.destCityIds,
      descriptionEn: src?.descriptionEn, imageUrl: src?.imageUrl,
    };
  });

  const kept: L[] = [];
  const fromTours: TourLine[] = [];
  for (const run of runsOf(plan)) {
    if (run.key === "current") kept.push(...placeLines(current.lines, current.days.length, run));
    else {
      const t = byId.get(run.key.slice(5))!;
      fromTours.push(...placeLines(t.lines, tourDayCount(t.tour.durationDays), run));
    }
  }
  const keepsCurrent = plan.some((p) => p.from === "current");
  if (keepsCurrent) kept.push(...current.lines.filter((l) => !l.dayNo));
  const base = baseTourId ? byId.get(baseTourId) : undefined;
  if (!keepsCurrent && base) fromTours.push(...base.lines.filter((l) => !l.dayNo));
  return { days, kept, added: fromTours.length ? linesFromTour(fromTours, n, o) : [], baseTourId: !keepsCurrent && base ? base.tour.id : undefined };
}

/** Câu tóm tắt cho thông báo: "3 ngày giữ · 5 ngày từ tour mẫu · 1 ngày trống cần soạn" */
export function planSummary(plan: PlanDay[]): string {
  const c = (f: PlanDay["from"]) => plan.filter((p) => p.from === f).length;
  return [c("current") && `${c("current")} ngày giữ`, c("tour") && `${c("tour")} ngày từ tour mẫu`, c("blank") && `${c("blank")} ngày trống cần soạn`].filter(Boolean).join(" · ");
}
