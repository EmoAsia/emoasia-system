"use client";

import { createContext, useContext } from "react";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";

/** Kiểu khung app: "classic" = sidebar cũ, "b4" = thanh ngang + menu dọc (cờ uxShell, docs/UX-PLAN.md 1.1) */
export type ShellKind = "classic" | "b4";
const ShellCtx = createContext<ShellKind>("classic");

export function ShellProvider({ kind, children }: { kind: ShellKind; children: React.ReactNode }) {
  return <ShellCtx.Provider value={kind}>{children}</ShellCtx.Provider>;
}

export const useShell = () => useContext(ShellCtx);

/** Nút thu / mở sidebar ở đầu trang — chỉ khung cũ (khung mới không có sidebar) */
export function SidebarToggle() {
  if (useShell() === "b4") return null;
  return (
    <>
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
    </>
  );
}
