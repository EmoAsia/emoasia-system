/** Chính sách huỷ của NCC (hồ sơ NCC): mốc số ngày trước ngày dùng dịch vụ → % phí trên thành tiền. Hộp huỷ dịch vụ tính sẵn phí theo mốc */
import { diffDays, fmtDate } from "./dates";
import { serviceAmount } from "./finance";
import type { ISODate, OpsService } from "./types";

export interface CancelTier {
  /** Huỷ khi còn dưới bấy nhiêu ngày tới ngày dùng */
  under: number;
  /** % thành tiền NCC giữ */
  pct: number;
}
const sorted = (tiers: CancelTier[]) => [...tiers].sort((a, b) => b.under - a.under);

/** Dạng chữ để gửi qua form và so bản: "14:50,7:100" */
export const policyText = (tiers?: CancelTier[] | null) => sorted(tiers ?? []).map((t) => `${t.under}:${t.pct}`).join(",");
export function parsePolicy(text: string): { tiers: CancelTier[] } | { error: string } {
  const tiers = sorted(text.split(",").map((x) => x.trim()).filter(Boolean).map((x) => { const [under, pct] = x.split(":").map((n) => (n?.trim() ? Number(n) : NaN)); return { under, pct }; }));
  if (tiers.length > 10) return { error: "Tối đa 10 mốc" };
  for (const [i, t] of tiers.entries()) {
    if (!Number.isInteger(t.under) || t.under < 1 || t.under > 365) return { error: "Số ngày từ 1 đến 365" };
    if (!(t.pct > 0 && t.pct <= 100)) return { error: "Phí huỷ lớn hơn 0, tối đa 100%" };
    if (i && t.under === tiers[i - 1].under) return { error: `Trùng mốc ${t.under} ngày` };
    if (i && t.pct < tiers[i - 1].pct) return { error: `Mốc ${t.under} ngày (${t.pct}%) phải mất phí bằng hoặc cao hơn mốc ${tiers[i - 1].under} ngày (${tiers[i - 1].pct}%)` };
  }
  return { tiers };
}

/** "Từ 14 ngày: miễn phí · 7–13 ngày: 50% · dưới 7 ngày: 100%"; chưa có chính sách = undefined */
export function policyLabel(tiers?: CancelTier[] | null): string | undefined {
  const ts = sorted(tiers ?? []);
  if (!ts.length) return undefined;
  return [`Từ ${ts[0].under} ngày: miễn phí`, ...ts.map((t, i) => {
    const from = ts[i + 1]?.under;
    return `${!from ? `dưới ${t.under} ngày` : from === t.under - 1 ? `${from} ngày` : `${from}–${t.under - 1} ngày`}: ${t.pct}%`;
  })].join(" · ");
}

/** % phí khi huỷ lúc còn `days` ngày tới ngày dùng (âm = đã qua ngày dùng) */
export const policyPct = (tiers: CancelTier[], days: number): number => sorted(tiers).filter((t) => days < t.under).at(-1)?.pct ?? 0;

export interface CancelFee {
  fee: number;
  /** Cách tính, khi theo chính sách của NCC; trống = NCC chưa có chính sách (hoặc chưa xác nhận dịch vụ), lấy số đã trả */
  why?: string;
}
/** Phí huỷ điền sẵn: theo chính sách NCC với dịch vụ đã xác nhận; không có thì coi NCC giữ hết số đã trả */
export function cancelFeeOf(s: Pick<OpsService, "status" | "date" | "unitPrice" | "quantity">, tiers: CancelTier[] | undefined | null, paid: number, today: ISODate): CancelFee {
  if (!tiers?.length || s.status !== "BOOKED" || !s.date) return { fee: Math.max(0, Math.round(paid)) };
  const days = diffDays(today, s.date), pct = policyPct(tiers, days);
  return { fee: Math.round((serviceAmount(s) * pct) / 100), why: `Theo chính sách NCC: ${days > 0 ? `còn ${days} ngày tới` : days === 0 ? "đúng" : "đã qua"} ngày dùng ${fmtDate(s.date)}, ${pct ? `phí ${pct}%` : "miễn phí"}` };
}
