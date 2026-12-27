"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db, getBooking } from "@/lib/data/repo";
import { fromRow, insertRow, nullify, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { notifyOps, notifySales } from "@/lib/data/trip-notify";
import { fmtDate } from "@/lib/domain/dates";
import {
  FLIGHT_BOOKED_BY, FLIGHT_DIRECTIONS, describeFlightChanges, flightErrors, flightLabel, normalizeAirport, normalizeFlightNo, normalizeTime,
  type Flight, type FlightInput,
} from "@/lib/domain/flights";
import { directionOf, sameFlight } from "@/lib/domain/ticket";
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

const str = z.string().trim().max(200);
const TicketRows = z.array(z.object({
  flightId: z.string().uuid().optional(), flightNo: str, depAirport: str, arrAirport: str, depDate: str, depTime: str, arrDate: str, arrTime: str,
  pnr: str.optional(), bookedBy: z.enum(FLIGHT_BOOKED_BY), travellerIds: z.array(z.string().uuid()).max(500),
})).min(1, "Chưa chọn chuyến nào").max(50, "Tối đa 50 chuyến một lần");

/**
 * Lưu các chuyến đọc từ vé đã xem lại: `flightId` = cập nhật chuyến có sẵn (giữ ghi chú), không có = thêm; chuyến cùng mã cùng ngày đã có thì bỏ qua.
 * `doneFiles` = khoá các file Drive đã lưu hết, chỉ để lần sau không chọn sẵn.
 */
export async function saveFlights(bookingId: string, input: unknown, doneFiles: unknown = []): Promise<{ error?: string; added?: number; updated?: number; skipped?: string[] }> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const p = TicketRows.safeParse(input), files = z.array(z.string().max(200)).max(200).safeParse(doneFiles);
  if (!p.success || !files.success) return { error: p.error?.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const travellers = (await db()).travellers.filter((t) => t.bookingId === b.id), all = travellers.map((t) => t.id);
  const rows: { flightId?: string; v: FlightInput }[] = [];
  for (const [i, r] of p.data.entries()) {
    const dep = normalizeAirport(r.depAirport), arr = normalizeAirport(r.arrAirport), direction = directionOf(dep, arr);
    if (!direction) return { error: `Chuyến ${i + 1}: không có sân bay Việt Nam` };
    const on = [...new Set(r.travellerIds)].filter((x) => all.includes(x));
    const v: FlightInput = {
      direction, flightNo: normalizeFlightNo(r.flightNo), depAirport: dep, arrAirport: arr, depDate: r.depDate, depTime: normalizeTime(r.depTime), arrDate: r.arrDate, arrTime: normalizeTime(r.arrTime),
      travellerIds: on.length === 0 || on.length === all.length ? [] : on, bookedBy: r.bookedBy, pnr: r.pnr?.toUpperCase() || undefined,
    };
    const err = Object.values(flightErrors(v))[0];
    if (err) return { error: `Chuyến ${i + 1}: ${err}` };
    rows.push({ flightId: r.flightId, v });
  }
  const ids = rows.flatMap((r) => r.flightId ?? []);
  if (new Set(ids).size !== ids.length) return { error: "Hai chuyến đang cập nhật vào cùng một chuyến có sẵn" };
  const names = (xs: string[]) => (xs.length ? travellers.filter((t) => xs.includes(t.id)).map((t) => t.name).join(", ") : "cả đoàn");
  const s = await sql();
  const r = await s.tx(async (q) => {
    // Khoá booking: bấm Lưu hai lần thì lần sau thấy chuyến vừa thêm
    await q("SELECT id FROM app.booking WHERE id = $1 FOR UPDATE", [b.id]);
    const have = (await q<Record<string, unknown>>("SELECT id, booking_id, direction, flight_no, dep_airport, arr_airport, dep_date::text AS dep_date, dep_time, arr_date::text AS arr_date, arr_time, traveller_ids, booked_by, pnr, note FROM app.booking_flight WHERE booking_id = $1", [b.id])).map((x) => fromRow<Flight>(x));
    const added: FlightInput[] = [], updated: { v: FlightInput; changes: string[] }[] = [], skipped: string[] = [];
    let lost = false;
    for (const { flightId, v } of rows) {
      const old = flightId ? have.find((x) => x.id === flightId) : undefined;
      if (flightId && !old) { skipped.push(v.flightNo); lost = true; continue; }
      if (have.some((x) => x !== old && sameFlight(x, v))) { skipped.push(v.flightNo); continue; }
      if (old) {
        const next = { ...v, note: old.note }, changes = describeFlightChanges(old, next, names);
        if (!changes.length) continue;
        await updateRow(q, "booking_flight", old.id, { ...nullify({ ...v }, ["pnr"]), travellerIds: JSON.stringify(v.travellerIds) });
        Object.assign(old, next);
        updated.push({ v, changes });
      } else {
        const id = await insertRow(q, "booking_flight", { bookingId: b.id, ...v, travellerIds: JSON.stringify(v.travellerIds) });
        have.push({ id, bookingId: b.id, ...v });
        added.push(v);
      }
    }
    return { added, updated, skipped, lost };
  });
  if (files.data.length && !r.lost) await audit(user.id, "booking_flight", b.id, "ticket_saved", { files: [...new Set(files.data)] });
  for (const v of r.added) await audit(user.id, "booking_flight", b.id, "create", { flightNo: v.flightNo, ticket: true });
  for (const { v, changes } of r.updated) await audit(user.id, "booking_flight", b.id, "update", { flightNo: v.flightNo, changes, ticket: true });
  if (r.added.length || r.updated.length) {
    const text = [r.added.length && `thêm chuyến bay ${r.added.map(flightLabel).join("; ")}`, ...r.updated.map(({ v, changes }) => `sửa chuyến bay ${v.flightNo}: ${changes.join(" · ")}`)].filter(Boolean).join("; ");
    await notifyOther(s.query, b, user, `${user.name} ${text}`);
    revalidatePath("/", "layout");
  }
  return { added: r.added.length, updated: r.updated.length, skipped: r.skipped };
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

