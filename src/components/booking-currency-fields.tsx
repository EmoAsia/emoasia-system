"use client";

import { useRef } from "react";
import { Field, NativeSelect } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { fxDriftText } from "@/lib/domain/booking-state";
import { stripThousands } from "@/lib/domain/money-text";
import type { BookingCurrency } from "@/lib/domain/types";

/** Đổi tiền tệ khi đang nhập giá: quy số trong ô theo tỷ giá đang nhập; đổi ngược lại mà chưa sửa gì thì về đúng số cũ (không mất số lẻ) */
export function usePriceConvert() {
  const back = useRef(new Map<string, string>());
  return (v: string, to: BookingCurrency, fx: string) => {
    const n = Number(v), rate = Number(fx);
    if (!n || !rate) return v;
    const old = back.current.get(`${to}|${rate}|${v}`);
    if (old) return old;
    const out = String(to === "USD" ? Math.round((n / rate) * 100) / 100 : Math.round(n * rate));
    back.current.set(`${to === "USD" ? "VND" : "USD"}|${rate}|${out}`, v);
    return out;
  };
}

/**
 * Tiền tệ của giá bán booking + tỷ giá (db/0150). Giá land tour / tour nước ngoài / vé máy bay nhập theo tiền tệ này;
 * tỷ giá (VND / 1 USD) điền sẵn theo Thông số kinh doanh, sửa được, lưu cố định theo booking.
 */
export function BookingCurrencyFields({ idPrefix = "", currency, onCurrency, fxRate, onFxRate, errors = {}, readOnly, hint, companyRate }: {
  idPrefix?: string;
  currency: BookingCurrency;
  onCurrency: (c: BookingCurrency) => void;
  fxRate: string;
  onFxRate: (v: string) => void;
  errors?: Record<string, string | undefined>;
  readOnly?: boolean;
  hint?: string;
  /** Tỷ giá ở Thông số kinh doanh — lệch nhiều thì cảnh báo ngay khi nhập */
  companyRate?: number;
}) {
  const drift = !readOnly && companyRate ? fxDriftText(Number(stripThousands(fxRate)) || undefined, companyRate) : undefined;
  return (
    <>
      <Field label="Tiền tệ giá bán" htmlFor={`${idPrefix}currency`} error={errors.currency} hint={hint}
        info="USD: giá bán nhập bằng USD, app quy VND theo tỷ giá của booking để tính lợi nhuận, hoa hồng, báo cáo. VND: bán cho khách Việt.">
        {readOnly ? (
          <>
            <input type="hidden" name="currency" value={currency} />
            <NativeSelect id={`${idPrefix}currency`} value={currency} disabled onChange={() => undefined}>
              <option value="USD">USD</option>
              <option value="VND">VND</option>
            </NativeSelect>
          </>
        ) : (
          <NativeSelect id={`${idPrefix}currency`} name="currency" value={currency} onChange={(e) => onCurrency(e.target.value as BookingCurrency)}>
            <option value="USD">USD</option>
            <option value="VND">VND</option>
          </NativeSelect>
        )}
      </Field>
      {currency === "USD" ? (
        <Field label="Tỷ giá (VND / 1 USD)" htmlFor={`${idPrefix}fxRate`} error={errors.fxRate} hint={drift && <span className="text-amber-700">{drift}</span>}>
          <MoneyInput id={`${idPrefix}fxRate`} name="fxRate" value={fxRate} onChange={onFxRate} readOnly={readOnly} />
        </Field>
      ) : (
        <div className="max-sm:hidden" />
      )}
    </>
  );
}
