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

/** Giá sales báo thật (12/2026): gần như luôn 3 sao; AI tự lên 4 sao làm giá cao hơn 15–30% và khách bỏ đi */
export const HOTEL_RULE = "Khách không nói hạng khách sạn: chọn 3 sao, hạng phòng cơ bản, giá trong nửa rẻ của danh sách; 3 sao không có thì nơi chưa ghi sao cùng tầm giá. Khách nói hạng nào theo hạng đó, vd. 3–4 sao thì tính 3 sao. Khách muốn so sánh 3 và 4 sao: bản 4 sao lấy tầm giá giữa danh sách, phòng có cửa sổ, hơn bản 3 sao rõ rệt. Nói rõ với người dùng đã chọn khách sạn nào";
/** Tuyến sales chào thật khi khách không nói nơi đi (20/22 báo giá đọc 12/2026) */
export const ROUTE_RULE = "Khách không nói nơi đi: lên Hà Nội – Sapa (Cát Cát, Fansipan); từ 6 ngày thêm Hạ Long trong ngày; từ 7 ngày có thể thêm Đà Nẵng – Hội An – Bà Nà";
/** Giá thấp dễ chốt hơn: không thêm thứ khách không cần */
export const LEAN_RULE = "Giữ giá gọn: không thêm miền, chặng bay, đêm tàu, guide đón tiễn sân bay khi khách không yêu cầu. Đoàn dưới 5 khách ưu tiên tour ghép, trừ khi khách muốn đi riêng hoặc tự chỉnh lịch. Khách muốn đi riêng: xe + guide riêng khi tham quan ở Hà Nội, Sapa…; chặng Hà Nội – Sapa vẫn đi limousine ghép và Hạ Long vẫn đi tàu ghép kèm xe, nói rõ với người dùng là đổi được sang xe riêng. Khách nhắc một điểm nằm ngoài tuyến đang đi thì giữ tuyến và hỏi lại, không thêm cả miền. Bay đến rạng sáng hoặc bay về ban đêm: không mua thêm đêm phòng, xếp đi thẳng lên Sapa hay tham quan rồi nhận phòng chiều, và nói khách có thể thêm đêm nếu muốn";

/** Cảnh báo khi đoàn đủ đông mà báo giá còn tour ghép trên bộ */
export function sharedTourNote(pax: number, lines: { category: string; name: string }[]): string | undefined {
  if (!isPrivateSize(pax)) return undefined;
  const names = [...new Set(lines.filter(isSharedLandTour).map((l) => l.name))];
  return names.length ? `Đoàn ${pax} khách nên đi tour riêng nhưng đang dùng tour ghép: ${names.join("; ")}. Thay bằng xe riêng + guide + vé + bữa ăn, trừ khi khách muốn ghép` : undefined;
}
