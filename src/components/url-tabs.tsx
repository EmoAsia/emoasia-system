"use client";

import { useState, type ComponentProps } from "react";
import { Tabs } from "@/components/ui/tabs";

/**
 * Tabs nhớ tab đang mở trên URL (`?tab=…`): gửi link thẳng tới tab, tải lại / lưu xong không nhảy về tab đầu.
 * Đổi tab chỉ thay URL (history.replaceState), không tải lại trang. Tab đầu tiên (`first`) không ghi vào URL.
 */
export function UrlTabs({ value, first, param = "tab", ...props }: Omit<ComponentProps<typeof Tabs>, "value" | "defaultValue" | "onValueChange"> & { value: string; first: string; param?: string }) {
  const [tab, setTab] = useState(value);
  return (
    <Tabs
      {...props}
      value={tab}
      onValueChange={(v) => {
        setTab(v);
        const url = new URL(window.location.href);
        if (v === first) url.searchParams.delete(param);
        else url.searchParams.set(param, v);
        window.history.replaceState(null, "", url); // null: để Next.js đồng bộ URL vào router (lưu xong / refresh không mất ?tab=)
      }}
    />
  );
}
