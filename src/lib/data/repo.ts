import "server-only";
import { bookingCommission, type BookingCommission } from "../domain/commission";
import { todayISO } from "../domain/dates";
import { bookingFinance, type BookingFinance } from "../domain/finance";
import type { Booking, ID, Lead, User } from "../domain/types";
import { createSeed, type DB } from "./seed";

/**
 * Repository giai đoạn frontend-first: dữ liệu giả trong bộ nhớ server.
 * Giai đoạn backend sẽ thay bằng PrismaRepository (Supabase) với cùng chữ ký hàm.
 * Lưu ý: dữ liệu reset khi server khởi động lại.
 */
const g = globalThis as unknown as { __emoDB?: DB };
export function db(): DB {
  if (!g.__emoDB) g.__emoDB = createSeed();
  return g.__emoDB;
}

export function resetDb() {
  g.__emoDB = createSeed();
}

let seq = 0;
export function newId(prefix: string): ID {
  return `${prefix}_${Date.now().toString(36)}${(++seq).toString(36)}`;
}

export function usersMap(): Map<ID, User> {
  return new Map(db().users.map((u) => [u.id, u]));
}

export function getUser(id?: ID): User | undefined {
  return id ? db().users.find((u) => u.id === id) : undefined;
}

export function getRequest(id: ID): Lead | undefined {
  return db().requests.find((r) => r.id === id);
}

export function getBooking(id: ID): Booking | undefined {
  return db().bookings.find((b) => b.id === id);
}

export interface BookingView {
  booking: Booking;
  finance: BookingFinance;
  commission: BookingCommission;
}

export function bookingView(b: Booking, today = todayISO()): BookingView {
  const d = db();
  const services = d.services.filter((s) => s.bookingId === b.id);
  const payments = d.payments.filter((p) => p.bookingId === b.id);
  const finance = bookingFinance(b, services, payments, d.supplierPayments, d.settings, today);
  const commission = bookingCommission(b, finance, usersMap());
  return { booking: b, finance, commission };
}

export function allBookingViews(today = todayISO()): BookingView[] {
  return db().bookings.map((b) => bookingView(b, today));
}
