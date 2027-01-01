"use client";

import { useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Field } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { autoTourCode, isAutoTourCode, salesTag } from "@/lib/domain/code";

/** Sales để lấy tag trong code (codeTag hoặc suy từ salesCode) */
export interface CodeSales {
  tag?: string;
  salesCode?: string;
}

export interface TourCodeInputs {
  name: string;
  sales?: CodeSales;
  start?: string;
}

/** Code gợi ý từ các ô; chưa có sales hoặc ngày đến → undefined */
export function suggestTourCode(i: TourCodeInputs): string | undefined {
  if (!i.sales || !i.name.trim()) return undefined;
  return autoTourCode({ start: i.start || undefined, tag: salesTag({ codeTag: i.sales.tag, salesCode: i.sales.salesCode }), name: i.name });
}

/** Code đang có do app sinh từ các ô này, kể cả kiểu cũ có số ngày / số khách → chưa ai sửa tay */
export function isSuggestedCode(code: string | undefined, i: TourCodeInputs & { days?: number; pax?: number }): boolean {
  return !!i.sales && isAutoTourCode(code, { start: i.start || undefined, tag: salesTag({ codeTag: i.sales.tag, salesCode: i.sales.salesCode }), name: i.name, days: i.days, pax: i.pax });
}

/**
 * Code tour chạy theo các ô (tên, sales, ngày đến).
 * - `initial`: code đang có (sửa request / chốt booking).
 * - `initialAuto`: `initial` do app sinh, chưa ai sửa tay (`isSuggestedCode`) → chạy theo các ô, code kiểu cũ thành kiểu mới.
 *   Không → coi là code sửa tay: giữ nguyên, chỉ gợi ý (nút "Theo gợi ý").
 * Xoá trắng ô code → quay lại chạy theo.
 */
export function useTourCode(inputs: TourCodeInputs, initial?: string, initialAuto = false) {
  const [manualCode, setManualCode] = useState(() => (initial && !initialAuto ? initial : ""));
  const suggested = suggestTourCode(inputs) ?? "";
  const preview = useMemo(
    () => (inputs.name.trim() ? autoTourCode({ start: inputs.start || undefined, tag: inputs.sales ? salesTag({ codeTag: inputs.sales.tag, salesCode: inputs.sales.salesCode }) : "XX", name: inputs.name }) ?? "" : ""),
    [inputs.name, inputs.sales, inputs.start],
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
      info="Tự chạy theo tên khách, sales, ngày đến (vd. 081226S5ALICE); chưa rõ ngày thì để trống. Code kiểu cũ vẫn dùng được. Sửa tay được, xoá trắng để chạy lại."
      hint={
        differs
          ? `Gợi ý: ${code.suggested}`
          : code.manual
            ? "Đã sửa tay"
            : !code.hasSales && code.preview
              ? noSalesHint
              : undefined
      }
      className={className}
    >
      <div className="flex gap-2">
        <Input id={id} name={name} className="font-mono" value={code.value} placeholder={code.preview || "Tự điền khi có tên khách và ngày đến"} onChange={(ev) => code.set(ev.target.value)} />
        {differs && (
          <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" onClick={code.reset}>
            <RotateCcw /> Theo gợi ý
          </Button>
        )}
      </div>
    </Field>
  );
}
