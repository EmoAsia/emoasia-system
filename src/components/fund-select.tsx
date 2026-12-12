import { Field, NativeSelect } from "@/components/form-field";

/** Quỹ chọn được khi ghi tiền (module Tài chính bật) */
export interface FundOption {
  id: string;
  name: string;
  currency: "VND" | "USD";
  /** Người giữ (Thông số kinh doanh › Danh mục chọn) — ô chọn gom nhóm theo người giữ */
  holder?: string;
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

/** Ô chọn quỹ (name = accountId). Không có quỹ → không hiện. */
export function FundSelect({ funds, label = "Quỹ", id = "accountId", name = "accountId", className, defaultValue, value, onChange, required }: {
  funds?: FundOption[]; label?: string; id?: string; name?: string; className?: string; defaultValue?: string; value?: string; onChange?: (v: string) => void; required?: boolean;
}) {
  if (!funds?.length) return null;
  return (
    <Field label={label} htmlFor={id} className={className}>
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
