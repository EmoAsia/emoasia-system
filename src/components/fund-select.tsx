import { Field, NativeSelect } from "@/components/form-field";

/** Quỹ chọn được khi ghi tiền (module Tài chính bật) */
export interface FundOption {
  id: string;
  name: string;
  currency: "VND" | "USD";
  /** Người giữ (Thông số kinh doanh › Danh mục chọn) — ô chọn gom nhóm theo người giữ */
  holder?: string;
  /** Tiền trả trước còn ở NCC (chỉ hiện khi trả đúng NCC đó) */
  prepaid?: boolean;
  balance?: number;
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

const fundText = (f: FundOption) => `${f.name}${f.currency === "USD" ? " (USD)" : ""}${f.balance !== undefined ? ` — còn ${Math.round(f.balance).toLocaleString("vi-VN")}` : ""}`;

/** Ô chọn quỹ (name = accountId). Không có quỹ → không hiện. `extra`: nhóm lựa chọn thêm (guide thu hộ, NCC giữ lại…) */
export function FundSelect({ funds: all, extra, label = "Quỹ", id = "accountId", name = "accountId", className, defaultValue, value, onChange, required }: {
  funds?: FundOption[]; extra?: { label: string; options: { value: string; label: string }[] }; label?: string; id?: string; name?: string; className?: string; defaultValue?: string; value?: string; onChange?: (v: string) => void; required?: boolean;
}) {
  const more = extra?.options.length ? extra : undefined;
  if (!all?.length && !more) return null;
  const prepaid = (all ?? []).filter((f) => f.prepaid), funds = (all ?? []).filter((f) => !f.prepaid);
  return (
    <Field label={label} htmlFor={id} className={className}>
      <NativeSelect id={id} name={name} defaultValue={value === undefined ? defaultValue ?? "" : undefined} value={value} onChange={onChange ? (e) => onChange(e.target.value) : undefined} required={required}>
        {!required && <option value="">— Chưa ghi quỹ —</option>}
        {required && <option value="" disabled>— Chọn quỹ —</option>}
        {prepaid.length > 0 && <optgroup label="Trả trước NCC">{prepaid.map((f) => <option key={f.id} value={f.id}>{fundText(f)}</option>)}</optgroup>}
        {funds.some((f) => f.holder)
          ? groupFundsByHolder(funds).map((g) => (
              <optgroup key={g.holder ?? ""} label={g.holder ?? "Chưa gán người giữ"}>
                {g.funds.map((f) => <option key={f.id} value={f.id}>{fundText(f)}</option>)}
              </optgroup>
            ))
          : funds.map((f) => <option key={f.id} value={f.id}>{fundText(f)}</option>)}
        {more && <optgroup label={more.label}>{more.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>}
      </NativeSelect>
    </Field>
  );
}
