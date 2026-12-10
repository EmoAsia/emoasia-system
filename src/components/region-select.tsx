import { NativeSelect } from "@/components/form-field";

/** Ô Vùng của dịch vụ điều hành: chọn thành phố trong danh mục điểm đến; giá trị cũ ngoài danh mục vẫn giữ */
export function RegionSelect({ regions, defaultValue, id = "region", name = "region" }: { regions: string[]; defaultValue?: string; id?: string; name?: string }) {
  const list = defaultValue && !regions.includes(defaultValue) ? [defaultValue, ...regions] : regions;
  return (
    <NativeSelect id={id} name={name} defaultValue={defaultValue ?? ""}>
      <option value="">—</option>
      {list.map((r) => <option key={r} value={r}>{r}</option>)}
    </NativeSelect>
  );
}
