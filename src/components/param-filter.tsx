"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { NativeSelect } from "@/components/form-field";

/** Ô lọc ghi vào địa chỉ (?<param>=…) — dùng ở view Board / Calendar, nơi server chỉ gửi phần đang xem */
export function ParamFilter({ param, label, all, none, options, value }: {
  param: string;
  label: string;
  /** Chữ của lựa chọn "tất cả" / "chưa có" (value "none"; bỏ trống = không có lựa chọn này) */
  all: string;
  none?: string;
  options: { value: string; label: string }[];
  value: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  return (
    <NativeSelect
      aria-label={label}
      className="h-8 w-40 sm:w-44"
      value={value}
      onChange={(e) => {
        const p = new URLSearchParams(sp.toString());
        if (e.target.value) p.set(param, e.target.value);
        else p.delete(param);
        p.delete("page");
        router.push(`${pathname}?${p.toString()}`);
      }}
    >
      <option value="">{all}</option>
      {none && <option value="none">{none}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </NativeSelect>
  );
}
