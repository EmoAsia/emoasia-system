import { NativeSelect } from "@/components/form-field";

/** Phương thức thanh toán — danh mục ở Thông số kinh doanh › Danh mục chọn (dùng chung thu khách / trả NCC) */
export function MethodSelect({ methods, id = "method", name = "method", defaultValue, value, onChange, className }: {
  methods: string[];
  id?: string;
  name?: string;
  defaultValue?: string;
  value?: string;
  onChange?: (v: string) => void;
  className?: string;
}) {
  const cur = value ?? defaultValue;
  const list = cur && !methods.includes(cur) ? [cur, ...methods] : methods;
  return (
    <NativeSelect
      id={id}
      name={name}
      className={className}
      {...(value !== undefined ? { value, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onChange?.(e.target.value) } : { defaultValue: defaultValue ?? "" })}
    >
      <option value="">—</option>
      {list.map((m) => <option key={m} value={m}>{m}</option>)}
    </NativeSelect>
  );
}
