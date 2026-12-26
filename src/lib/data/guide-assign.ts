import { conflictsFor, guideSpan, type Assignment } from "@/lib/domain/resources";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import type { OpsService } from "@/lib/domain/types";
import { fromRow, insertRow, updateRow } from "./rows";
import type { Query } from "./sql";

export type GuideRow = { category: string; status: string; date?: string | null; quantity: number; resourceId?: string | null; supplierName?: string | null };
type Span = NonNullable<ReturnType<typeof guideSpan>>;
type Busy = Assignment & { code: string };
export interface GuideCtx { bookingId: string; userId: string }

const same = (x: Span, y: Span) => x.resourceId === y.resourceId && x.dateFrom === y.dateFrom && x.dateTo === y.dateTo;
const clashText = (name: string | null | undefined, xs: Busy[]) => (xs.length ? `${name ?? "Guide"} đã được phân công trùng ngày ở: ${[...new Set(xs.map((x) => x.code))].join(", ")}` : undefined);

/** Lịch của các guide này: phân công ở booking đang xét + ở booking khác chưa huỷ */
async function assignmentsOf(q: Query, ids: string[], bookingId: string): Promise<Busy[]> {
  return (await q(
    "SELECT a.*, b.code FROM app.resource_assignment a JOIN app.booking b ON b.id = a.booking_id WHERE a.resource_id = ANY($1::uuid[]) AND (b.status <> 'CANCELLED' OR a.booking_id = $2)",
    [ids, bookingId],
  )).map((x) => fromRow<Busy>(x));
}

const log = (q: Query, c: GuideCtx, name: string | null | undefined, s: Span) =>
  insertRow(q, "ops_log", { bookingId: c.bookingId, date: todayISO(), content: `Phân công guide ${name ?? ""} (${fmtDate(s.dateFrom)} – ${fmtDate(s.dateTo)})`, byId: c.userId });

/** Nhập guide một lần: dòng Guide có ngày → phân công luôn, trừ khi người này đã được phân công ở booking trong các ngày đó. Trả về cảnh báo trùng lịch */
export async function assignGuideOf(q: Query, c: GuideCtx, v: GuideRow): Promise<string | undefined> {
  const span = guideSpan(v);
  if (!span) return undefined;
  const clash = conflictsFor({ ...span, id: "" }, await assignmentsOf(q, [span.resourceId], c.bookingId)) as Busy[];
  if (clash.some((x) => x.bookingId === c.bookingId)) return undefined;
  await insertRow(q, "resource_assignment", { ...span, bookingId: c.bookingId, createdById: c.userId });
  await log(q, c, v.supplierName, span);
  return clashText(v.supplierName, clash);
}

/**
 * Dòng Guide đổi người / ngày / số ngày / huỷ → lịch phân công đi theo: phân công sinh từ dòng cũ (đúng người, đúng khoảng ngày cũ)
 * dời sang dòng mới, giữ ghi chú. Phân công còn dòng Guide khác cần (vd. phụ cấp cùng guide cùng ngày) hoặc khác khoảng ngày
 * (sửa tay ở thẻ Guide & tài xế) không đụng tới. Gọi SAU khi đã ghi dòng dịch vụ `serviceId`; `assign`: chưa có thì phân công.
 */
export async function moveGuideAssignment(q: Query, c: GuideCtx, serviceId: string, old: GuideRow, next: GuideRow, assign = false): Promise<string | undefined> {
  const a = guideSpan(old), b = guideSpan(next);
  if (!a && !b) return undefined;
  // Khôi phục dòng đã huỷ → phân công lại (lúc huỷ đã gỡ)
  const back = !a && !!b && old.status === "CANCELLED";
  if (a && b && same(a, b)) return assign ? assignGuideOf(q, c, next) : undefined;
  const all = await assignmentsOf(q, [a?.resourceId, b?.resourceId].filter((x): x is string => !!x), c.bookingId);
  const mine = a ? all.find((x) => x.bookingId === c.bookingId && same(x, a)) : undefined;
  const others = a ? (await q("SELECT * FROM app.ops_service WHERE booking_id = $1 AND id <> $2 AND category = 'GUIDE'", [c.bookingId, serviceId])).map((x) => fromRow<OpsService>(x)) : [];
  const shared = !!a && others.some((x) => { const y = guideSpan(x); return !!y && same(y, a); });
  const want = !!b && (assign || back || (!!mine && a!.resourceId === b.resourceId));
  if (!mine || shared) return want ? assignGuideOf(q, c, next) : undefined;
  const clash = want ? (conflictsFor({ ...b!, id: "" }, all.filter((x) => x !== mine)) as Busy[]) : [];
  // Không cần nữa, hoặc booking đã có phân công khác phủ ngày mới → bỏ; còn lại dời chính dòng phân công đó
  if (!want || clash.some((x) => x.bookingId === c.bookingId)) {
    await q("DELETE FROM app.resource_assignment WHERE id = $1", [mine.id]);
    return undefined;
  }
  await updateRow(q, "resource_assignment", mine.id, { ...b! });
  await log(q, c, next.supplierName, b!);
  return clashText(next.supplierName, clash);
}
