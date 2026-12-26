"use client";

import { useState } from "react";
import { savePaymentFees } from "@/app/actions/settings";
import { InlineActionForm } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { AmountInput } from "@/components/money-input";
import type { Settings } from "@/lib/domain/types";

/** Phí thanh toán theo phương thức; ô trống = không thu của khách */
export function PaymentFeesForm({ s }: { s: Pick<Settings, "paymentMethods" | "paymentFees" | "invoiceFeeMethod"> }) {
  return (
    <InlineActionForm action={savePaymentFees} submitLabel="Lưu phí thanh toán">
      {(e) => <Rows s={s} error={e.paymentFees} />}
    </InlineActionForm>
  );
}

function Rows({ s, error }: { s: Pick<Settings, "paymentMethods" | "paymentFees" | "invoiceFeeMethod">; error?: string }) {
  const [rows, setRows] = useState(() => [...new Set([...s.paymentMethods, ...(s.paymentFees ?? []).map((x) => x.method)])].map((method) => {
    const f = s.paymentFees?.find((x) => x.method === method);
    return { method, pct: f?.pct || undefined, fixed: f?.fixed || undefined } as { method: string; pct?: number; fixed?: number };
  }));
  const [auto, setAuto] = useState(s.invoiceFeeMethod ?? "");
  const set = (i: number, patch: { pct?: number; fixed?: number }) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const charged = rows.filter((r) => r.pct || r.fixed);
  return (
    <div className="col-span-full grid gap-4">
      <input type="hidden" name="paymentFees" value={JSON.stringify({ fees: rows.map((r) => ({ method: r.method, pct: r.pct ?? 0, fixed: r.fixed ?? 0 })), auto })} />
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1 pr-1.5 font-medium">Phương thức</th>
            <th className="w-20 py-1 pr-1.5 font-medium">Phí (%)</th>
            <th className="w-32 py-1 font-medium">Cố định (VND)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.method} className="border-t">
              <td className="py-1.5 pr-1.5">{r.method}</td>
              <td className="py-1.5 pr-1.5"><AmountInput aria-label={`Phí % ${r.method}`} className="px-2" currency="USD" value={r.pct} placeholder="—" onValue={(n) => set(i, { pct: n ?? undefined })} /></td>
              <td className="py-1.5"><AmountInput aria-label={`Phí cố định ${r.method}`} className="px-2" value={r.fixed} placeholder="—" onValue={(n) => set(i, { fixed: n ?? undefined })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <Field label="Tự thêm vào invoice mới" htmlFor="feeAuto" info="Invoice mới có sẵn dòng Payment fee của phương thức này. Khách trả bằng cách khác thì sales đổi hoặc bỏ dòng ngay trên invoice.">
        <NativeSelect id="feeAuto" value={charged.some((r) => r.method === auto) ? auto : ""} onChange={(e) => setAuto(e.target.value)}>
          <option value="">Không tự thêm</option>
          {charged.map((r) => <option key={r.method}>{r.method}</option>)}
        </NativeSelect>
      </Field>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
