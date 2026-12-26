"use client";

import { useEffect, type RefObject } from "react";

/**
 * Server báo lỗi từng ô → mở khối đang gập chứa ô lỗi, cuộn tới và đặt con trỏ vào ô lỗi đầu tiên.
 * Form dài mà lỗi nằm ngoài khung nhìn thì bấm nút trông như không chạy.
 */
export function useFocusError(form: RefObject<HTMLElement | null>, errors: Record<string, string | undefined> | undefined) {
  useEffect(() => {
    if (!errors || !Object.values(errors).some(Boolean)) return;
    const box = form.current?.querySelector<HTMLElement>("[data-invalid]");
    if (!box) return;
    for (let d = box.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
    box.scrollIntoView({ block: "center" });
    // Nút ⓘ trong nhãn đứng trước ô nhập nên không lấy "button" đầu tiên
    (box.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea, [role=combobox]") ?? box.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [form, errors]);
}
