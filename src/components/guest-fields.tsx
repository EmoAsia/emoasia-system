"use client";

import { useState } from "react";
import { Field } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { ageInfo, type Ages } from "@/lib/domain/guests";

/** Số khách đang nhập ở form tạo / chốt / sửa booking */
export function useGuests(init: { adults?: number; children?: number; infants?: number }) {
  const [v, setV] = useState({ adults: String(init.adults ?? ""), children: String(init.children ?? 0), infants: String(init.infants ?? 0) });
  const n = { adults: Number(v.adults) || 0, children: Number(v.children) || 0, infants: Number(v.infants) || 0 };
  return { v, setV, ...n, pax: n.adults + n.children };
}

const FIELDS = [["adults", "Người lớn"], ["children", "Trẻ em"], ["infants", "Em bé"]] as const;

export function GuestFields({ guests: { v, setV }, errors, idPrefix = "", readOnly, ages }: { ages?: Ages; guests: ReturnType<typeof useGuests>; errors: Record<string, string | undefined>; idPrefix?: string; readOnly?: boolean }) {
  const info = ageInfo(ages);
  return (
    <div className="grid grid-cols-3 gap-3">
      {FIELDS.map(([k, label]) => (
        <Field key={k} label={label} htmlFor={idPrefix + k} error={errors[k]} info={info[k]}>
          <Input id={idPrefix + k} name={k} inputMode="numeric" value={v[k]} readOnly={readOnly} onChange={(e) => { const x = e.target.value.replace(/\D/g, ""); setV((o) => ({ ...o, [k]: x })); }} />
        </Field>
      ))}
    </div>
  );
}
