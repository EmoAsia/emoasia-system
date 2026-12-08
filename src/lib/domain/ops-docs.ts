import { diffDays } from "./dates";
import type { Supplier } from "./catalog";
import { supplierDueDate } from "./suppliers";
import { serviceAmount } from "./finance";
import type { Booking, ISODate, OpsService, SupplierPayment, Traveller } from "./types";

/** Rooming list: gom khách theo phòng; khách chưa xếp phòng để riêng */
export function roomingList(travellers: Pick<Traveller, "id" | "name" | "sex" | "nationality" | "passportNo" | "room" | "note">[]) {
  const rooms = new Map<string, typeof travellers>();
  const unassigned: typeof travellers = [];
  for (const t of travellers) {
    const r = t.room?.trim();
    if (!r) unassigned.push(t);
    else rooms.set(r, [...(rooms.get(r) ?? []), t]);
  }
  const list = [...rooms.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
    .map(([room, guests]) => ({ room, guests }));
  return { rooms: list, unassigned };
}

/** CSV (UTF-8 có BOM để Excel đọc đúng tiếng Việt) */
export function toCsv(rows: (string | number | undefined | null)[][]): string {
  const cell = (v: string | number | undefined | null) => {
    const s = v === undefined || v === null ? "" : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `﻿${rows.map((r) => r.map(cell).join(",")).join("\n")}`;
}

export function roomingCsv(b: Pick<Booking, "code" | "customerName">, hotel: Pick<OpsService, "description" | "date" | "checkOut" | "bookingRef">, travellers: Parameters<typeof roomingList>[0]): string {
  const { rooms, unassigned } = roomingList(travellers);
  const nights = hotel.date && hotel.checkOut ? diffDays(hotel.date, hotel.checkOut) : "";
  const rows: (string | number | undefined)[][] = [
    ["Rooming list", hotel.description],
    ["Group", `${b.customerName} (${b.code})`],
    ["Check-in", hotel.date, "Check-out", hotel.checkOut, "Nights", nights],
    ["Booking ref", hotel.bookingRef ?? ""],
    [],
    ["Room", "#", "Guest name", "Sex", "Nationality", "Passport", "Note"],
  ];
  for (const r of rooms) r.guests.forEach((g, i) => rows.push([i === 0 ? r.room : "", i + 1, g.name, g.sex, g.nationality, g.passportNo, g.note]));
  for (const g of unassigned) rows.push(["(chưa xếp)", "", g.name, g.sex, g.nationality, g.passportNo, g.note]);
  return toCsv(rows);
}

/** Một dịch vụ còn phải trả NCC (cho trang Trả NCC gộp) */
export interface Outstanding {
  service: OpsService;
  booking: Booking;
  amount: number;
  paid: number;
  due: number;
  /** Hạn trả: hạn cọc NCC nếu có, không thì ngày dịch vụ */
  dueDate?: ISODate;
}

/** Các khoản còn phải trả, gom theo nhà cung cấp (bỏ dịch vụ / booking huỷ) */
export function outstandingBySupplier(
  services: OpsService[],
  payments: SupplierPayment[],
  bookings: Booking[],
  /** Điều khoản thanh toán của NCC (D22) → hạn trả; không có thì hạn = hạn cọc / ngày dịch vụ */
  termsOf?: (supplierId: string) => Pick<Supplier, "paymentMethod" | "paymentDays"> | undefined,
): { key: string; name: string; supplierId?: string; items: Outstanding[]; total: number }[] {
  const paid = new Map<string, number>();
  for (const p of payments) paid.set(p.opsServiceId, (paid.get(p.opsServiceId) ?? 0) + p.amount);
  const byId = new Map(bookings.map((b) => [b.id, b]));
  const groups = new Map<string, { key: string; name: string; supplierId?: string; items: Outstanding[]; total: number }>();
  for (const s of services) {
    const b = byId.get(s.bookingId);
    if (!b || b.status === "CANCELLED" || s.status === "CANCELLED") continue;
    const amount = serviceAmount(s);
    const p = paid.get(s.id) ?? 0;
    const due = amount - p;
    if (due <= 0.5) continue;
    const name = s.supplierName?.trim() || "Chưa có nhà cung cấp";
    const key = s.supplierId ?? `name:${name.toLowerCase()}`;
    const g = groups.get(key) ?? { key, name, supplierId: s.supplierId, items: [], total: 0 };
    g.items.push({ service: s, booking: b, amount, paid: p, due, dueDate: supplierDueDate(s.supplierId ? termsOf?.(s.supplierId) : undefined, s.date, s.depositDue) });
    g.total += due;
    groups.set(key, g);
  }
  for (const g of groups.values()) g.items.sort((a, c) => (a.dueDate ?? "9").localeCompare(c.dueDate ?? "9"));
  return [...groups.values()].sort((a, c) => (a.items[0]?.dueDate ?? "9").localeCompare(c.items[0]?.dueDate ?? "9"));
}
