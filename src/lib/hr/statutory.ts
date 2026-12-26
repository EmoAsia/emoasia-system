/**
 * Thuế TNCN + bảo hiểm bắt buộc. Hàm thuần. Luật đổi số thì thêm một kỳ vào STATUTORY; bảng lương tháng cũ vẫn tính theo kỳ của nó.
 */
export const TAX_METHODS = ["PROGRESSIVE", "FLAT10", "NONE"] as const;
export type TaxMethod = (typeof TAX_METHODS)[number];
export const TAX_METHOD_LABEL: Record<TaxMethod, string> = { PROGRESSIVE: "Luỹ tiến", FLAT10: "Khấu trừ 10%", NONE: "Không khấu trừ" };

export interface Statutory {
  /** Áp dụng từ tháng YYYY-MM */
  fromMonth: string;
  personalDeduction: number;
  dependentDeduction: number;
  /** [đến mức (null = không giới hạn), %] theo thu nhập tính thuế / tháng, tăng dần */
  taxBrackets: [number | null, number][];
  flatTaxRate: number;
  flatTaxFrom: number;
  /** Lương cao nhất tính BHXH + BHYT */
  insuranceCap: number;
  regionMinWage: number;
}

/** % đóng: BHXH + BHYT (theo trần lương cơ sở) và BHTN, phần người lao động 10,5% / công ty 21,5% (chưa gồm kinh phí công đoàn) */
const INSURANCE = { employee: { main: 9.5, job: 1 }, employer: { main: 20.5, job: 1 } };
/** Luật 109/2025/QH15, NQ 110/2025/UBTVQH15: giảm trừ 15,5 / 6,2 triệu, biểu thuế 5 bậc từ kỳ 2026 */
const TAX_2026 = { personalDeduction: 15_500_000, dependentDeduction: 6_200_000, taxBrackets: [[10e6, 5], [30e6, 10], [60e6, 20], [100e6, 30], [null, 35]] as [number | null, number][], flatTaxRate: 10 };
/** Lương tối thiểu: vùng I */
export const STATUTORY: Statutory[] = [
  // Lương cơ sở 2.340.000; lương tối thiểu NĐ 293/2025/NĐ-CP
  { fromMonth: "2026-01", ...TAX_2026, flatTaxFrom: 2_000_000, insuranceCap: 46_800_000, regionMinWage: 5_310_000 },
  // Lương cơ sở 2.530.000 (NĐ 161/2026/NĐ-CP); khấu trừ 10% từ 5 triệu mỗi lần trả (NĐ 253/2026/NĐ-CP)
  { fromMonth: "2026-07", ...TAX_2026, flatTaxFrom: 5_000_000, insuranceCap: 50_600_000, regionMinWage: 5_310_000 },
  // Lương tối thiểu NĐ 399/2026/NĐ-CP
  { fromMonth: "2027-01", ...TAX_2026, flatTaxFrom: 5_000_000, insuranceCap: 50_600_000, regionMinWage: 5_700_000 },
];

/** Tham số áp dụng cho tháng: kỳ mới nhất không sau tháng đó (tháng cũ hơn kỳ đầu tiên: kỳ đầu tiên) */
export const statutoryAt = (month: string): Statutory => STATUTORY.filter((x) => x.fromMonth <= month).at(-1) ?? STATUTORY[0];

/** Không hưởng lương từ số ngày công này trong tháng thì tháng đó không đóng bảo hiểm (Điều 33 Luật BHXH 2024) */
export const NO_INSURANCE_DAYS = 14;

/** Bảo hiểm 1 tháng: BHXH, BHYT tính tới mức trần; BHTN trần 20 × lương tối thiểu vùng. `uncovered` = số công không hưởng lương hợp đồng chính thức */
export function insuranceOf(base: number | null | undefined, uncovered: number, s: Statutory): { employee: number; employer: number } {
  if (!base || uncovered >= NO_INSURANCE_DAYS) return { employee: 0, employer: 0 };
  const main = Math.min(base, s.insuranceCap), job = Math.min(base, 20 * s.regionMinWage);
  const of = (r: { main: number; job: number }) => Math.round((main * r.main + job * r.job) / 100);
  return { employee: of(INSURANCE.employee), employer: of(INSURANCE.employer) };
}

/** Thuế trên thu nhập tính thuế theo biểu luỹ tiến */
export function progressiveTax(taxed: number, brackets: Statutory["taxBrackets"]): number {
  let tax = 0, from = 0;
  for (const [to, pct] of brackets) {
    if (taxed <= from) break;
    tax += ((Math.min(taxed, to ?? Infinity) - from) * pct) / 100;
    if (to === null) break;
    from = to;
  }
  return Math.round(tax);
}

/** Thuế TNCN khấu trừ trong tháng. `taxable` = thu nhập chịu thuế (đã bỏ khoản miễn thuế), chưa trừ bảo hiểm và giảm trừ */
export function incomeTax(i: { method: TaxMethod; taxable: number; insurance: number; dependents: number }, s: Statutory): number {
  if (i.method === "NONE" || i.taxable <= 0) return 0;
  if (i.method === "FLAT10") return i.taxable >= s.flatTaxFrom ? Math.round((i.taxable * s.flatTaxRate) / 100) : 0;
  return progressiveTax(i.taxable - i.insurance - s.personalDeduction - i.dependents * s.dependentDeduction, s.taxBrackets);
}
