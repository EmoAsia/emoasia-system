"use client";

import { useState, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { Tabs } from "@/components/ui/tabs";
import { useRun } from "@/components/use-run";

/**
 * Tabs nhớ tab đang mở trên URL (`?tab=…`): gửi link thẳng tới tab, tải lại / lưu xong không nhảy về tab đầu.
 * Mặc định đổi tab chỉ thay URL (history.replaceState), không tải lại trang. Tab đầu tiên (`first`) không ghi vào URL.
 * `navigate`: đổi tab = điều hướng (server chỉ dựng tab đang mở — cho trang có tab nặng); giữ nội dung cũ tới khi tab mới sẵn sàng.
 */
export function UrlTabs({ value, first, param = "tab", navigate, ...props }: Omit<ComponentProps<typeof Tabs>, "value" | "defaultValue" | "onValueChange"> & { value: string; first: string; param?: string; navigate?: boolean }) {
  const [tab, setTab] = useState(value);
  const router = useRouter();
  const [pending, start] = useRun();
  return (
    <Tabs
      {...props}
      value={tab}
      aria-busy={pending || undefined}
      className={[props.className, pending ? "opacity-70 transition-opacity" : ""].filter(Boolean).join(" ") || undefined}
      onValueChange={(v) => {
        setTab(v);
        const url = new URL(window.location.href);
        if (v === first) url.searchParams.delete(param);
        else url.searchParams.set(param, v);
        if (navigate) start(() => router.replace(`${url.pathname}${url.search}`, { scroll: false }));
        else window.history.replaceState(null, "", url); // null: để Next.js đồng bộ URL vào router (lưu xong / refresh không mất ?tab=)
      }}
    />
  );
}
