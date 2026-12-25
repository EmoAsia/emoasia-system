/**
 * Chữ trong ô tiền ↔ số. Hiển thị: VND "17.940.000", USD "1,250.50" (2 số lẻ).
 * Đọc: nhận cả hai kiểu viết — có cả "." và "," thì dấu đứng sau là dấu thập phân; một loại dấu mà mọi nhóm đủ 3 số là
 * phân cách nghìn ("1.250" = 1250, không ai ghi tiền 3 số lẻ), còn lại là dấu thập phân ("1250,5").
 */
export function stripThousands(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const s = v.trim().replace(/\s/g, "");
  if (/^-?\d{1,3}([.,]\d{3})+$/.test(s)) return s.replace(/[.,]/g, "");
  const i = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (/^-?\d[\d.,]*$/.test(s) && i > 0) {
    const [head, tail] = [s.slice(0, i), s.slice(i + 1)];
    const other = s[i] === "." ? "," : ".";
    if (!head.includes(s[i]) && (!head.includes(other) || /^-?\d{1,3}([.,]\d{3})+$/.test(head))) return `${head.replace(/[.,]/g, "")}${tail ? `.${tail}` : ""}`;
  }
  return s;
}

/** Hiện số VND có dấu chấm nghìn khi đang gõ; chữ không phải số giữ nguyên */
export function formatThousands(v: string): string {
  const digits = v.replace(/\D/g, "");
  if (!digits) return "";
  return Number(digits).toLocaleString("vi-VN");
}

/** Số USD dạng "1250.5" (đang gõ dở: "1250.") → "1,250.5" */
export function formatUsdText(v: string): string {
  const [int = "", dec] = v.split(".");
  if (!int && dec === undefined) return "";
  return `${Number(int || 0).toLocaleString("en-US")}${dec === undefined ? "" : `.${dec}`}`;
}

/** Đọc ô USD khi đang gõ (ô luôn hiện dạng "1,250.5") → "1250.5"; `prev` = chữ đang hiện trước đó, để phân biệt gõ từng phím với dán cả số */
export function typeUsd(raw: string, prev: string): string {
  let s = raw.replace(/[^\d.,]/g, "");
  if (s.length > prev.length + 1) s = String(stripThousands(s) ?? "").replace(/,/g, "");
  else if (/^\d{1,3}\.\d{3}$/.test(s)) s = s.replace(".", ""); // "1.25" gõ thêm "0": kiểu Việt 1.250
  else {
    if (s.endsWith(",") && !s.includes(".")) s = `${s.slice(0, -1)}.`; // dấu phẩy thập phân
    s = s.replace(/,/g, "");
  }
  const [int, ...rest] = s.split(".");
  return rest.length ? `${int || "0"}.${rest.join("").slice(0, 2)}` : int;
}
