"use server";

import { revalidatePath } from "next/cache";
import { audit, db, getBooking } from "@/lib/data/repo";
import { insertRow, nullify, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { notifyOps, notifySales } from "@/lib/data/trip-notify";
import { fmtDate } from "@/lib/domain/dates";
import {
  FLIGHT_BOOKED_BY, FLIGHT_DIRECTIONS, describeFlightChanges, flightErrors, flightLabel, normalizeAirport, normalizeFlightNo, normalizeTime,
  type Flight, type FlightInput,
} from "@/lib/domain/flights";
import type { Booking, User } from "@/lib/domain/types";
import { canEditOps, canEditTravellers, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { FormState } from "./bookings";

/**
 * Thông tin sales giao điều hành (DESIGN.md D20): chuyến bay có cấu trúc + yêu cầu dịch vụ.
 * Sửa sau khi đã gửi điều hành → điều hành được báo; điều hành sửa → sales được báo.
 */


async function load(id: string): Promise<{ user: User; b?: Booking }> {
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) return { user };
  return { user, b };
}

/** Báo bên còn lại: sales sửa → điều hành (sau khi gửi); điều hành sửa → sales */
async function notifyOther(q: Parameters<typeof notifyOps>[0], b: Booking, user: User, text: string, group?: string) {
  await notifyOps(q, b, user, text, { group });
  if (canEditOps(user)) await notifySales(q, b, user, text, { group });
}

// ---------------- Chuyến bay ----------------

function parseFlight(form: FormData, travellerIds: string[]): { v?: FlightInput; errors?: Record<string, string> } {
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const picked = form.getAll("travellerIds").map(String).filter((x) => travellerIds.includes(x));
  const v: FlightInput = {
    direction: s("direction") as FlightInput["direction"],
    flightNo: normalizeFlightNo(s("flightNo")),
    depAirport: normalizeAirport(s("depAirport")),
    arrAirport: normalizeAirport(s("arrAirport")),
    depDate: s("depDate"),
    depTime: normalizeTime(s("depTime")),
    arrDate: s("arrDate"),
    arrTime: normalizeTime(s("arrTime")),
    // Chọn đủ cả đoàn (hoặc không chọn ai) → lưu rỗng = cả đoàn, khách thêm sau cũng tính vào
    travellerIds: picked.length === 0 || picked.length === travellerIds.length ? [] : picked,
    bookedBy: (FLIGHT_BOOKED_BY as readonly string[]).includes(s("bookedBy")) ? (s("bookedBy") as FlightInput["bookedBy"]) : "CUSTOMER",
    pnr: s("pnr").toUpperCase() || undefined,
    note: s("note") || undefined,
  };
  if (!(FLIGHT_DIRECTIONS as readonly string[]).includes(v.direction)) return { errors: { direction: "Chọn loại chuyến" } };
  const errors = flightErrors(v);
  return Object.keys(errors).length ? { errors: errors as Record<string, string> } : { v };
}

export async function saveFlight(bookingId: string, flightId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const d = await db();
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  const old = flightId ? d.flights.find((f) => f.id === flightId && f.bookingId === b.id) : undefined;
  if (flightId && !old) return { error: "Không tìm thấy chuyến bay" };
  const { v, errors } = parseFlight(form, travellers.map((t) => t.id));
  if (!v) return { fieldErrors: errors };
  const row = { ...nullify({ ...v }, ["pnr", "note"]), travellerIds: JSON.stringify(v.travellerIds) };
  const names = (ids: string[]) => (ids.length ? travellers.filter((t) => ids.includes(t.id)).map((t) => t.name).join(", ") : "cả đoàn");
  const q = (await sql()).query;
  if (old) {
    const diff = describeFlightChanges(old, v, names);
    if (diff.length === 0) return { ok: true };
    await updateRow(q, "booking_flight", old.id, row);
    await audit(user.id, "booking_flight", b.id, "update", { flightNo: v.flightNo, changes: diff });
    await notifyOther(q, b, user, `${user.name} sửa chuyến bay ${old.flightNo}: ${diff.join(" · ")}`);
  } else {
    await insertRow(q, "booking_flight", { bookingId: b.id, ...row });
    await audit(user.id, "booking_flight", b.id, "create", { flightNo: v.flightNo });
    await notifyOther(q, b, user, `${user.name} thêm chuyến bay ${flightLabel(v)} (${names(v.travellerIds)})`);
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteFlight(bookingId: string, flightId: string) {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return;
  const q = (await sql()).query;
  const gone = await q<Flight>("DELETE FROM app.booking_flight WHERE id = $1 AND booking_id = $2 RETURNING flight_no AS \"flightNo\", dep_date::text AS \"depDate\"", [flightId, bookingId]);
  if (!gone.length) return;
  await audit(user.id, "booking_flight", b.id, "delete", { flightNo: gone[0].flightNo });
  await notifyOther(q, b, user, `${user.name} xoá chuyến bay ${gone[0].flightNo} (${fmtDate(gone[0].depDate)})`);
  revalidatePath("/", "layout");
}

