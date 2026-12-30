import { cityNorm } from "./city";

/**
 * Quy tắc công ty (12/2026): đoàn từ 5 khách đi tour riêng. Chỉ áp dụng cho tham quan trên bộ — tàu Hạ Long / Lan Hạ trong ngày, cano đảo,
 * xe giường nằm lên Sapa, food tour, cooking class vẫn ghép được với đoàn đông.
 */
export const PRIVATE_FROM_PAX = 5;
export const isPrivateSize = (pax: number) => pax >= PRIVATE_FROM_PAX;

const STILL_SHARED = /\b(tau|cano|cruise|dao|cu lao cham|water bus|mua roi|food tour|vespa|jeep|cooking|di bo duoi|di them|phu thu)\b/;
/** Tour ghép tham quan trên bộ: đoàn đủ đông thì thay bằng xe riêng + guide + vé + bữa ăn */
export const isSharedLandTour = (l: { category: string; name: string }): boolean => {
  const name = cityNorm(l.name);
  return l.category === "JOIN_TOUR" && /\bghep\b/.test(name) && !STILL_SHARED.test(name);
};

export const PRIVATE_RULE = `Đoàn từ ${PRIVATE_FROM_PAX} khách làm tour riêng: tham quan trên bộ dùng xe riêng + guide + vé + bữa ăn, không dùng tour ghép, trừ khi khách muốn ghép hoặc cần giá rẻ nhất. Vẫn ghép được: tàu Hạ Long / Lan Hạ trong ngày, cano đảo, xe giường nằm / limousine Hà Nội – Sapa, food tour, cooking class`;

/** Cảnh báo khi đoàn đủ đông mà báo giá còn tour ghép trên bộ */
export function sharedTourNote(pax: number, lines: { category: string; name: string }[]): string | undefined {
  if (!isPrivateSize(pax)) return undefined;
  const names = [...new Set(lines.filter(isSharedLandTour).map((l) => l.name))];
  return names.length ? `Đoàn ${pax} khách nên đi tour riêng nhưng đang dùng tour ghép: ${names.join("; ")}. Thay bằng xe riêng + guide + vé + bữa ăn, trừ khi khách muốn ghép` : undefined;
}
