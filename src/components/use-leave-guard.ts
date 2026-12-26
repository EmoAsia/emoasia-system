"use client";

import { useEffect } from "react";

export const LEAVE_UNSAVED = "Có thay đổi chưa lưu. Rời đi và bỏ thay đổi?";

/** Còn thay đổi chưa lưu: hỏi trước khi đóng tab, tải lại, hoặc bấm link sang trang khác */
export function useLeaveGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.getAttribute("href")!.startsWith("#") || confirm(LEAVE_UNSAVED)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("beforeunload", onLeave);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onLeave);
      window.removeEventListener("click", onClick, true);
    };
  }, [dirty]);
}
