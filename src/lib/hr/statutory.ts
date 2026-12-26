/**
 * Thuế TNCN + bảo hiểm bắt buộc theo tham số có kỳ hiệu lực (bảng `hr_statutory`, sửa ở Thông số kinh doanh › Lương & ngày lễ).
 * Hàm thuần. Nguồn từng con số: docs/HR.md.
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
  empSocial: number; empHealth: number; empUnemployment: number;
  coSocial: number; coHealth: number; coUnemployment: number;
  /** Kinh phí công đoàn (% công ty đóng) */
  unionFee: number;
  note?: string;
}

/** Tham số áp dụng cho tháng: kỳ mới nhất không sau tháng đó (tháng cũ hơn kỳ đầu tiên: kỳ đầu tiên) */
export function statutoryAt(rows: Statutory[], month: string): Statutory {
  const xs = [...rows].sort((a, b) => a.fromMonth.localeCompare(b.fromMonth));
  const hit = xs.filter((x) => x.fromMonth <= month).at(-1) ?? xs[0];
  if (!hit) throw new Error("Chưa có tham số lương (hr_statutory)");
  return hit;
}

/** Không hưởng lương từ số ngày công này trong tháng thì tháng đó không đóng bảo hiểm (Điều 33 Luật BHXH 2024) */
export const NO_INSURANCE_DAYS = 14;

export const empInsuranceRate = (s: Statutory) => s.empSocial + s.empHealth + s.empUnemployment;
export const coInsuranceRate = (s: Statutory) => s.coSocial + s.coHealth + s.coUnemployment + s.unionFee;

/** Bảo hiểm 1 tháng: BHXH, BHYT tính tới mức trần; BHTN trần 20 × lương tối thiểu vùng. `uncovered` = số công không hưởng lương hợp đồng chính thức */
export function insuranceOf(base: number | null | undefined, uncovered: number, s: Statutory): { employee: number; employer: number } {
  if (!base || uncovered >= NO_INSURANCE_DAYS) return { employee: 0, employer: 0 };
  const main = Math.min(base, s.insuranceCap), job = Math.min(base, 20 * s.regionMinWage);
  const r = (v: number) => Math.round(v / 100);
  return {
    employee: r(main * (s.empSocial + s.empHealth) + job * s.empUnemployment),
    employer: r(main * (s.coSocial + s.coHealth + s.unionFee) + job * s.coUnemployment),
  };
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
