"use client";

import { useEffect } from "react";
import { Download } from "lucide-react";

/** Tải PDF = in trang (cùng một mẫu với link web). Khi in, mở hết các phần thu gọn. */
export function PrintButton({ label = "Download PDF", className }: { label?: string; className?: string }) {
  useEffect(() => {
    const open = () => document.querySelectorAll("details").forEach((d) => d.setAttribute("open", ""));
    window.addEventListener("beforeprint", open);
    return () => window.removeEventListener("beforeprint", open);
  }, []);
  return (
    <button type="button" onClick={() => window.print()} className={className}>
      <Download className="size-4" /> {label}
    </button>
  );
}
