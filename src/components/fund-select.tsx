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
  /** Số dư hiện tại, chỉ gửi cho người có quyền tài chính */
  balance?: number;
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

const num = (v: number, cur: "VND" | "USD") => (cur === "USD" ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : Math.round(v).toLocaleString("vi-VN"));
/** `left`: ô chọn quỹ chi ra → kèm số dư */
const fundText = (f: FundOption, left = false) => `${f.name}${f.currency === "USD" ? " (USD)" : ""}${f.balance !== undefined && (left || f.prepaid) ? ` — còn ${num(f.balance, f.currency)}` : ""}`;

/**
 * Ô chọn quỹ (name = accountId). Không có quỹ → không hiện. `currency` = tiền tệ của khoản tiền: báo khi quỹ khác tiền tệ.
 * `extra`: nhóm lựa chọn thêm (guide thu hộ, NCC giữ lại…). `spend`: số tiền sắp chi từ quỹ này → hiện số dư từng quỹ, báo khi quỹ không đủ.
 */
export function FundSelect({ funds: all, extra, label = "Quỹ", id = "accountId", name = "accountId", className, defaultValue, value, onChange, required, error, currency, spend }: {
  funds?: FundOption[]; spend?: number; extra?: { label: string; options: { value: string; label: string }[] }; label?: string; id?: string; name?: string; className?: string; defaultValue?: string; value?: string; onChange?: (v: string) => void; required?: boolean; error?: string; currency?: "VND" | "USD";
}) {
  const more = extra?.options.length ? extra : undefined;
  if (!all?.length && !more) return null;
  const prepaid = (all ?? []).filter((f) => f.prepaid), funds = (all ?? []).filter((f) => !f.prepaid);
  const fund = currency && value ? funds.find((f) => f.id === value) : undefined;
  const picked = spend !== undefined && value ? all?.find((f) => f.id === value) : undefined;
  const short = picked?.balance !== undefined && picked.currency === (currency ?? picked.currency) && spend! > picked.balance + 0.5 ? spend! - picked.balance : 0;
  const other = fund && fund.currency !== currency ? <span className="text-amber-700">Quỹ {fund.currency}, khoản tiền {currency}: quy theo tỷ giá</span>
    : short ? <span className="text-amber-700">Quỹ không đủ, thiếu {num(short, picked!.currency)}{picked!.currency === "USD" ? " USD" : "đ"}</span> : undefined;
  return (
    <Field label={label} htmlFor={id} className={className} error={error} hint={other}>
      <NativeSelect id={id} name={name} defaultValue={value === undefined ? defaultValue ?? "" : undefined} value={value} onChange={onChange ? (e) => onChange(e.target.value) : undefined} required={required}>
        {!required && <option value="">— Chưa ghi quỹ —</option>}
        {required && <option value="" disabled>— Chọn quỹ —</option>}
        {prepaid.length > 0 && <optgroup label="Trả trước NCC">{prepaid.map((f) => <option key={f.id} value={f.id}>{fundText(f)}</option>)}</optgroup>}
        {funds.some((f) => f.holder)
          ? groupFundsByHolder(funds).map((g) => (
              <optgroup key={g.holder ?? ""} label={g.holder ?? "Chưa gán người giữ"}>
                {g.funds.map((f) => <option key={f.id} value={f.id}>{fundText(f, spend !== undefined)}</option>)}
              </optgroup>
            ))
          : funds.map((f) => <option key={f.id} value={f.id}>{fundText(f, spend !== undefined)}</option>)}
        {more && <optgroup label={more.label}>{more.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>}
      </NativeSelect>
    </Field>
  );
}
