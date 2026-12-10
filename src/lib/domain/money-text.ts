/**
 * Ô tiền VND hiện dấu chấm nghìn ("17.940.000"). Khi gửi form, chữ có thể còn dấu chấm / khoảng trắng:
 * bỏ dấu phân cách nghìn để zod `coerce.number()` đọc được. Số thập phân ("212.5", USD) giữ nguyên.
 */
export function stripThousands(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const s = v.trim().replace(/\s/g, "");
  if (/^-?\d{1,3}([.,]\d{3})+$/.test(s)) return s.replace(/[.,]/g, "");
  return s;
}

/** Hiện số VND có dấu chấm nghìn khi đang gõ; chữ không phải số giữ nguyên */
export function formatThousands(v: string): string {
  const digits = v.replace(/\D/g, "");
  if (!digits) return "";
  return Number(digits).toLocaleString("vi-VN");
}
