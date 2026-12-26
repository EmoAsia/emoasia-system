import type { RequestStatus } from "./types";

/** Nhóm lý do không chốt (request.lost_code, db/0173) — bấm chọn, ghi chú thêm nằm ở lost_reason */
export const LOST_CODES = ["PRICE", "COMPETITOR", "NO_REPLY", "POSTPONED", "NOT_FIT", "JUNK", "OTHER"] as const;
export type LostCode = (typeof LOST_CODES)[number];
export const LOST_LABEL: Record<LostCode, string> = {
  PRICE: "Giá cao",
  COMPETITOR: "Chọn công ty khác",
  NO_REPLY: "Không phản hồi",
  POSTPONED: "Hoãn / đổi kế hoạch",
  NOT_FIT: "Không phù hợp",
  JUNK: "Trùng / spam",
  OTHER: "Khác",
};

/** "Giá cao · khách chỉ có 500 USD" — chưa chọn nhóm (dữ liệu cũ) thì chỉ có ghi chú */
export function lostText(r: { lostCode?: string | null; lostReason?: string | null }): string {
  const label = r.lostCode && r.lostCode !== "OTHER" ? LOST_LABEL[r.lostCode as LostCode] : undefined;
  return [label, r.lostReason?.trim()].filter(Boolean).join(" · ") || (r.lostCode ? LOST_LABEL.OTHER : "");
}

/** Trùng / spam không phải cơ hội bán: không tính vào mẫu số tỷ lệ chốt */
export const isJunk = (r: { status: RequestStatus | string; lostCode?: string | null }) => r.status === "LOST" && r.lostCode === "JUNK";

/** Lỗi khi đóng request: phải chọn nhóm; nhóm Khác phải ghi rõ */
export function lostError(code: LostCode | undefined, note: string | undefined): Record<string, string> | undefined {
  if (!code) return { lostCode: "Chọn lý do" };
  if (code === "OTHER" && !note?.trim()) return { lostReason: "Ghi rõ lý do" };
}

/** Số request không chốt theo lý do, nhiều trước */
export function lostByReason(rows: { status: string; lostCode?: string | null }[]): { code: LostCode; n: number }[] {
  const n = new Map<LostCode, number>();
  for (const r of rows) if (r.status === "LOST") { const c = (r.lostCode as LostCode) ?? "OTHER"; n.set(c, (n.get(c) ?? 0) + 1); }
  return LOST_CODES.filter((c) => n.has(c)).map((code) => ({ code, n: n.get(code)! })).sort((a, b) => b.n - a.n);
}
