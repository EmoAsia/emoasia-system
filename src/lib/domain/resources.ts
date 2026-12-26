import { addDays, diffDays } from "./dates";
import type { ISODate, OpsService } from "./types";

/** Guide / tài xế và phân công theo ngày (O2) */
export const RESOURCE_KINDS = ["GUIDE", "DRIVER"] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];
export const RESOURCE_KIND_LABEL: Record<ResourceKind, string> = { GUIDE: "Guide", DRIVER: "Tài xế" };

export interface Resource {
  id: string;
  kind: ResourceKind;
  name: string;
  phone?: string;
  region?: string;
  languages?: string;
  vehicle?: string;
  dailyRate?: number;
  note?: string;
  active: boolean;
}

export interface Assignment {
  id: string;
  resourceId: string;
  bookingId: string;
  dateFrom: ISODate;
  dateTo: ISODate;
  note?: string;
  /** Link phiếu guide riêng của phân công này (/g/<token>) */
  guideToken?: string;
}

const overlap = (a: Pick<Assignment, "dateFrom" | "dateTo">, b: Pick<Assignment, "dateFrom" | "dateTo">) => a.dateFrom <= b.dateTo && b.dateFrom <= a.dateTo;

/** Phân công còn giữ lịch: bỏ booking đã huỷ (guide rảnh lại những ngày đó) */
export function activeAssignments(d: { assignments: Assignment[]; bookings: { id: string; status: string }[] }): Assignment[] {
  const off = new Set(d.bookings.filter((b) => b.status === "CANCELLED").map((b) => b.id));
  return off.size ? d.assignments.filter((a) => !off.has(a.bookingId)) : d.assignments;
}

/** Khoảng ngày phân công tương ứng một dòng Guide của phiếu điều tour (SL = số ngày) */
export function guideSpan(s: { category: string; status: string; resourceId?: string | null; date?: string | null; quantity: number }): Pick<Assignment, "resourceId" | "dateFrom" | "dateTo"> | undefined {
  if (s.category !== "GUIDE" || s.status === "CANCELLED" || !s.resourceId || !s.date) return undefined;
  return { resourceId: s.resourceId, dateFrom: s.date, dateTo: addDays(s.date, Math.max(1, Math.ceil(s.quantity)) - 1) };
}

/** Các phân công khác của cùng người bị trùng ngày với phân công đang xét */
export function conflictsFor(a: Pick<Assignment, "id" | "resourceId" | "dateFrom" | "dateTo"> & { id?: string }, all: Assignment[]): Assignment[] {
  return all.filter((x) => x.resourceId === a.resourceId && x.id !== a.id && overlap(a, x));
}

/** Người rảnh trong khoảng ngày (không có phân công nào trùng) */
export function isAvailable(resourceId: string, from: ISODate, to: ISODate, all: Assignment[], exceptBookingId?: string): boolean {
  return !all.some((x) => x.resourceId === resourceId && x.bookingId !== exceptBookingId && overlap({ dateFrom: from, dateTo: to }, x));
}

/** Dời cả tour: mọi ngày dịch vụ / giữ chỗ / phân công dịch theo số ngày chênh */
export function shiftDates<T extends Record<string, unknown>>(row: T, keys: (keyof T)[], delta: number): Partial<T> {
  const out: Partial<T> = {};
  for (const k of keys) {
    const v = row[k];
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) out[k] = addDays(v, delta) as T[keyof T];
  }
  return out;
}

/** Dịch vụ đã xác nhận phải xác nhận lại với NCC sau khi dời ngày */
export const needsReconfirm = (s: Pick<OpsService, "status">) => s.status === "BOOKED" || s.status === "ON_HOLD" || s.status === "REQUESTED" || s.status === "WAITLIST";

export const dayCount = (a: Pick<Assignment, "dateFrom" | "dateTo">) => diffDays(a.dateFrom, a.dateTo) + 1;

/** Diễn giải thay đổi booking cho điều hành: "Số khách 5 → 6 · Ngày đến 20/01 → 21/01" */
export function describeBookingChanges(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const vn = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split("-").reverse().join("/") : v === null || v === undefined || v === "" ? "—" : String(v));
  const LABEL: Record<string, string> = {
    adults: "Người lớn", children: "Trẻ em", infants: "Em bé", startDate: "Ngày đến", endDate: "Ngày về", customerName: "Tên khách", phone: "SĐT", email: "Email", nationality: "Quốc tịch", note: "Ghi chú",
  };
  return Object.keys(LABEL)
    .filter((k) => k in after && vn(before[k]) !== vn(after[k]))
    .map((k) => `${LABEL[k]} ${vn(before[k])} → ${vn(after[k])}`);
}
