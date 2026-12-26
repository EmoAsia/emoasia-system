import { diffDays } from "./dates";
import type { Booking, OpsService, Traveller } from "./types";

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
  for (const g of unassigned) rows.push(["(unassigned)", "", g.name, g.sex, g.nationality, g.passportNo, g.note]);
  return toCsv(rows);
}

