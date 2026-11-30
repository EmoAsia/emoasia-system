"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Xuất CSV (mở được bằng Excel, có BOM UTF-8 để giữ tiếng Việt) */
export function ExportCsvButton({ rows, filename }: { rows: (string | number)[][]; filename: string }) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        const esc = (v: string | number) => {
          const s = String(v ?? "");
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const csv = "﻿" + rows.map((r) => r.map(esc).join(",")).join("\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
      }}
    >
      <Download /> Excel
    </Button>
  );
}
