import { Field, NativeSelect } from "@/components/form-field";

/** Quỹ chọn được khi ghi tiền (module Tài chính bật) */
export interface FundOption {
  id: string;
  name: string;
  currency: "VND" | "USD";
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
        {funds.map((f) => <option key={f.id} value={f.id}>{f.name}{f.currency === "USD" ? " (USD)" : ""}</option>)}
      </NativeSelect>
    </Field>
  );
}
