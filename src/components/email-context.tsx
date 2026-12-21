"use client";

import { createContext, useContext } from "react";

/** Khả năng gửi email từ app của người đang đăng nhập (docs/EMAIL.md) — đặt ở layout (app) */
export interface EmailCaps {
  /** Gửi từ app được (cờ emailSend bật + địa chỉ thuộc tên miền Workspace) — không thì dùng mailto */
  on: boolean;
  /** log: preview / local — chỉ ghi lại, không gửi */
  mode: "live" | "log";
  /** Địa chỉ người gửi */
  from: string;
}

const Ctx = createContext<EmailCaps>({ on: false, mode: "log", from: "" });

export function EmailProvider({ caps, children }: { caps: EmailCaps; children: React.ReactNode }) {
  return <Ctx.Provider value={caps}>{children}</Ctx.Provider>;
}

export const useEmailCaps = () => useContext(Ctx);
