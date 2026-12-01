/**
 * Tên nhà cung cấp nhập tự do trên Phiếu điều tour: gợi ý tên đã dùng + cảnh báo gần trùng
 * (tránh "Xe Minh Phát" / "xe minh phat" / "Minh Phat" thành 3 NCC khác nhau ở trang Trả NCC, công nợ).
 */

/** Khoá so trùng: bỏ dấu, đ→d, chữ thường, bỏ ký tự không phải chữ/số */
export function supplierKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Tên đã dùng, sắp theo số lần dùng (nhiều trước); gộp các biến thể cùng khoá về cách viết dùng nhiều nhất */
export function knownSupplierNames(names: (string | undefined | null)[]): string[] {
  const byKey = new Map<string, Map<string, number>>();
  for (const raw of names) {
    const n = raw?.trim();
    if (!n) continue;
    const k = supplierKey(n);
    if (!k) continue;
    const m = byKey.get(k) ?? new Map<string, number>();
    m.set(n, (m.get(n) ?? 0) + 1);
    byKey.set(k, m);
  }
  return [...byKey.values()]
    .map((m) => {
      const [best] = [...m.entries()].sort((a, b) => b[1] - a[1]);
      const total = [...m.values()].reduce((t, x) => t + x, 0);
      return { name: best[0], total };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "vi"))
    .map((x) => x.name);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * Tên đang nhập có trùng / gần trùng tên đã có không (khác cách viết).
 * Trả về tên đã có để gợi ý "Có phải …?"; undefined nếu khớp đúng hoặc không giống tên nào.
 */
export function similarSupplier(input: string, known: string[]): string | undefined {
  const v = input.trim();
  const k = supplierKey(v);
  if (k.length < 3) return undefined;
  if (known.includes(v)) return undefined;
  const same = known.find((n) => supplierKey(n) === k);
  if (same) return same;
  // Gần trùng: lệch ≤ 1 ký tự (tên ngắn) / ≤ 2 ký tự (tên ≥ 8 ký tự), hoặc tên này nằm gọn trong tên kia
  const max = k.length >= 8 ? 2 : 1;
  let best: { name: string; d: number } | undefined;
  for (const n of known) {
    const nk = supplierKey(n);
    if (nk.length < 3) continue;
    const contains = (nk.length >= 4 && k.includes(nk)) || (k.length >= 4 && nk.includes(k));
    const d = contains ? 0.5 : Math.abs(nk.length - k.length) > max ? 99 : levenshtein(k, nk);
    if (d <= max && (!best || d < best.d)) best = { name: n, d };
  }
  return best?.name;
}

/** Dòng chi phí tổng do import từ Manage Bookings tạo (1 dòng / booking) */
export const IMPORT_COST_DESCRIPTION = "Chi phí chuẩn (import)";
export const isImportCostLine = (s: { description?: string | null }) => s.description === IMPORT_COST_DESCRIPTION;
