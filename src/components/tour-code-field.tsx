"use client";

import { useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Field } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { buildTourCode, salesTag } from "@/lib/domain/code";

/** Sales để lấy tag trong code (codeTag hoặc suy từ salesCode) */
export interface CodeSales {
  tag?: string;
  salesCode?: string;
}

export interface TourCodeInputs {
  name: string;
  sales?: CodeSales;
  start?: string;
  days?: number;
  pax?: number;
}

/** Code gợi ý từ các ô; chưa có sales → undefined */
export function suggestTourCode(i: TourCodeInputs): string | undefined {
  if (!i.sales || !i.name.trim()) return undefined;
  return buildTourCode({ start: i.start || undefined, tag: salesTag({ codeTag: i.sales.tag, salesCode: i.sales.salesCode }), name: i.name, days: i.days || 0, pax: i.pax || 0 });
}

/**
 * Code tour chạy theo các ô (tên, sales, ngày đến, số ngày, số khách).
 * - `initial`: code đang có (sửa request / chốt booking).
 * - `initialAuto`: code mà các ô ban đầu sinh ra — `initial` trùng với nó nghĩa là chưa ai sửa tay → tiếp tục chạy theo.
 *   Khác → coi là code sửa tay: giữ nguyên, chỉ gợi ý (nút "Theo gợi ý").
 * Xoá trắng ô code → quay lại chạy theo.
 */
export function useTourCode(inputs: TourCodeInputs, initial?: string, initialAuto?: string) {
  const [manualCode, setManualCode] = useState(() => (initial && initial !== initialAuto ? initial : ""));
  const suggested = suggestTourCode(inputs) ?? "";
  const preview = useMemo(
    () => (inputs.name.trim() ? buildTourCode({ start: inputs.start || undefined, tag: inputs.sales ? salesTag({ codeTag: inputs.sales.tag, salesCode: inputs.sales.salesCode }) : "XX", name: inputs.name, days: inputs.days || 0, pax: inputs.pax || 0 }) : ""),
    [inputs.name, inputs.sales, inputs.start, inputs.days, inputs.pax],
  );
  const manual = manualCode.trim() !== "";
  return {
    value: manual ? manualCode : suggested || (initial && !inputs.sales ? initial : ""),
    suggested,
    preview,
    manual,
    hasSales: !!inputs.sales,
    set: setManualCode,
    reset: () => setManualCode(""),
  };
}

export type TourCodeState = ReturnType<typeof useTourCode>;

/** Ô Code tour + gợi ý + nút "Theo gợi ý" */
export function TourCodeField({
  code, id = "code", name = "code", label = "Code tour", error, className = "sm:col-span-2",
  noSalesHint = "Chọn sales để có tag sales trong code (chưa chia thì code được tạo khi chia sales)",
}: { code: TourCodeState; id?: string; name?: string; label?: string; error?: string; className?: string; noSalesHint?: string }) {
  const differs = code.manual && code.suggested && code.value !== code.suggested;
  return (
    <Field
      label={label}
      htmlFor={id}
      error={error}
      hint={
        differs
          ? `Khác code gợi ý ${code.suggested} (theo ngày, số ngày, số khách hiện tại) — bấm “Theo gợi ý” hoặc xoá trắng để code tự chạy theo`
          : code.manual
            ? "Đã sửa tay — xoá trắng để code tự chạy theo các ô"
            : !code.hasSales && code.preview
              ? noSalesHint
              : "Tự chạy theo tên khách, sales, ngày đến, số ngày, số khách — sửa tay được"
      }
      className={className}
    >
      <div className="flex gap-2">
        <Input id={id} name={name} className="font-mono" value={code.value} placeholder={code.preview || "Nhập tên khách để có code"} onChange={(ev) => code.set(ev.target.value)} />
        {differs && (
          <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" onClick={code.reset}>
            <RotateCcw /> Theo gợi ý
          </Button>
        )}
      </div>
    </Field>
  );
}
