import { diffDays } from "./dates";
import { VISA_STATUS_LABEL, type Booking, type OpsService, type Traveller } from "./types";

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


export const sexText = (sex?: string) => (sex === "F" ? "Nữ" : sex === "M" ? "Nam" : sex ?? "");

type GroupListGuest = Pick<Traveller, "name" | "sex" | "dob" | "nationality" | "passportNo" | "passportIssued" | "passportExpiry" | "visaStatus" | "room" | "note">;
/**
 * Cột chọn được của danh sách đoàn (Excel + bản in), theo thứ tự này. Mặc định = các cột trong file "DANH SÁCH ĐOÀN" sales làm tay
 * trên Drive + Ghi chú; `off` = không chọn sẵn. Họ và tên luôn có.
 */
export const GROUP_LIST_COLS: { id: string; label: string; width: number; date?: boolean; off?: boolean; value: (t: GroupListGuest, i: number) => string | number | undefined }[] = [
  { id: "no", label: "STT", width: 6, value: (_, i) => i + 1 },
  { id: "name", label: "Họ và tên", width: 36, value: (t) => t.name },
  { id: "sex", label: "Giới tính", width: 10, value: (t) => sexText(t.sex) },
  { id: "dob", label: "Ngày sinh", width: 13, date: true, value: (t) => t.dob },
  { id: "nationality", label: "Quốc tịch", width: 18, value: (t) => t.nationality },
  { id: "passport", label: "Hộ chiếu", width: 15, value: (t) => t.passportNo },
  { id: "issued", label: "Ngày cấp", width: 13, date: true, value: (t) => t.passportIssued },
  { id: "expiry", label: "Ngày hết hạn", width: 14, date: true, value: (t) => t.passportExpiry },
  { id: "visa", label: "Visa", width: 20, off: true, value: (t) => (t.visaStatus ? VISA_STATUS_LABEL[t.visaStatus] : undefined) },
  { id: "room", label: "Phòng", width: 12, off: true, value: (t) => t.room },
  { id: "note", label: "Ghi chú", width: 30, value: (t) => t.note },
];
export const GROUP_LIST_DEFAULT = GROUP_LIST_COLS.filter((c) => !c.off).map((c) => c.id);
/** Cột theo danh sách id; không gửi / không có id nào đúng → mặc định */
export function groupListCols(ids?: string[]) {
  const pick = ids?.filter((x) => GROUP_LIST_COLS.some((c) => c.id === x)) ?? [];
  const on = pick.length ? pick : GROUP_LIST_DEFAULT;
  return GROUP_LIST_COLS.filter((c) => c.id === "name" || on.includes(c.id));
}
/** Tên file không dấu, chỉ chữ số và gạch: "danh-sach-doan-081226-S5-ALICE-6D-7P" */
export const groupListFile = (code: string) => `danh-sach-doan-${code.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").replace(/[^A-Za-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "")}`;
