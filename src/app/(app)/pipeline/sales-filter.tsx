"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { NativeSelect } from "@/components/form-field";

export function SalesFilter({ options, value }: { options: { id: string; name: string }[]; value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  return (
    <NativeSelect
      aria-label="Lọc theo sales"
      className="h-8 w-44"
      value={value}
      onChange={(e) => {
        const p = new URLSearchParams(sp.toString());
        if (e.target.value) p.set("s", e.target.value);
        else p.delete("s");
        router.push(`${pathname}?${p.toString()}`);
      }}
    >
      <option value="">Tất cả sales</option>
      <option value="none">Chưa chia</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>{o.name}</option>
      ))}
    </NativeSelect>
  );
}
