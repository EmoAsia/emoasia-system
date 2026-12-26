import { Field, NativeSelect } from "@/components/form-field";

/** Quỹ chọn được khi ghi tiền (module Tài chính bật) */
export interface FundOption {
  id: string;
  name: string;
  currency: "VND" | "USD";
  /** Người giữ (Thông số kinh doanh › Danh mục chọn) — ô chọn gom nhóm theo người giữ */
  holder?: string;
  /** Phương thức thanh toán đổ vào quỹ này (Quỹ & danh mục) */
  methods?: string[];
}

/** Quỹ nhận gợi ý theo phương thức: quỹ có khai phương thức đó, ưu tiên đúng tiền tệ */
export function suggestFund<T extends Pick<FundOption, "currency" | "methods">>(funds: T[] | undefined, method: string | undefined, currency: "VND" | "USD"): T | undefined {
  const m = method?.trim().toLowerCase();
  const fits = m ? (funds ?? []).filter((f) => f.methods?.some((x) => x.trim().toLowerCase() === m)) : [];
  return fits.find((f) => f.currency === currency) ?? fits[0];
}

/** Gom quỹ theo người giữ (giữ thứ tự xuất hiện); quỹ chưa gán người giữ ở nhóm cuối */
export function groupFundsByHolder<T extends Pick<FundOption, "holder">>(funds: T[]): { holder?: string; funds: T[] }[] {
  const m = new Map<string, T[]>();
  for (const f of funds) {
    const k = f.holder ?? "";
    m.set(k, [...(m.get(k) ?? []), f]);
  }
  const out: { holder?: string; funds: T[] }[] = [...m.entries()].filter(([k]) => k).map(([k, v]) => ({ holder: k, funds: v }));
  if (m.has("")) out.push({ holder: undefined, funds: m.get("")! });
  return out;
}

/** Ô chọn quỹ (name = accountId). Không có quỹ → không hiện. `currency` = tiền tệ của khoản tiền: báo khi quỹ khác tiền tệ */
export function FundSelect({ funds, label = "Quỹ", id = "accountId", name = "accountId", className, defaultValue, value, onChange, required, error, currency }: {
  funds?: FundOption[]; label?: string; id?: string; name?: string; className?: string; defaultValue?: string; value?: string; onChange?: (v: string) => void; required?: boolean; error?: string; currency?: "VND" | "USD";
}) {
  if (!funds?.length) return null;
  const fund = currency && value ? funds.find((f) => f.id === value) : undefined;
  const other = fund && fund.currency !== currency ? <span className="text-amber-700">Quỹ {fund.currency}, khoản tiền {currency}: quy theo tỷ giá</span> : undefined;
  return (
    <Field label={label} htmlFor={id} className={className} error={error} hint={other}>
      <NativeSelect id={id} name={name} defaultValue={value === undefined ? defaultValue ?? "" : undefined} value={value} onChange={onChange ? (e) => onChange(e.target.value) : undefined} required={required}>
        {!required && <option value="">— Chưa ghi quỹ —</option>}
        {required && <option value="" disabled>— Chọn quỹ —</option>}
        {funds.some((f) => f.holder)
          ? groupFundsByHolder(funds).map((g) => (
              <optgroup key={g.holder ?? ""} label={g.holder ?? "Chưa gán người giữ"}>
                {g.funds.map((f) => <option key={f.id} value={f.id}>{f.name}{f.currency === "USD" ? " (USD)" : ""}</option>)}
              </optgroup>
            ))
          : funds.map((f) => <option key={f.id} value={f.id}>{f.name}{f.currency === "USD" ? " (USD)" : ""}</option>)}
      </NativeSelect>
    </Field>
  );
}
