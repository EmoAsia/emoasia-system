import "server-only";
import { emailDomain } from "../domain/email";

/**
 * Chế độ gửi email (docs/EMAIL.md):
 * - live: gửi thật qua Gmail API của Workspace — chỉ ở Production (VERCEL_ENV=production),
 *   cần GOOGLE_SERVICE_ACCOUNT_JSON (service account có domain-wide delegation, quyền gmail.send)
 *   + GMAIL_DOMAINS (tên miền Workspace, cách nhau dấu phẩy). EMAIL_MODE=log để tạm tắt gửi thật.
 * - log: không gửi gì, chỉ ghi lại trong app — preview, local, test, hoặc Production chưa cấu hình.
 */
export type EmailMode = "live" | "log";

export interface EmailConfig {
  mode: EmailMode;
  /** Có khoá service account */
  hasKey: boolean;
  /** Tên miền Workspace gửi được */
  domains: string[];
  /** Vì sao đang ở chế độ log (hiện ở Quản trị › Tích hợp) */
  reason?: string;
}

export function emailConfig(env: Record<string, string | undefined> = process.env): EmailConfig {
  const hasKey = !!env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  const domains = (env.GMAIL_DOMAINS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const reason =
    env.VERCEL_ENV !== "production" ? "Không phải Production (preview / local chỉ ghi log)"
    : env.EMAIL_MODE === "log" ? "EMAIL_MODE=log"
    : !hasKey ? "Chưa có GOOGLE_SERVICE_ACCOUNT_JSON"
    : domains.length === 0 ? "Chưa có GMAIL_DOMAINS"
    : undefined;
  return { mode: reason ? "log" : "live", hasKey, domains, reason };
}

/** Người dùng gửi được bằng địa chỉ của mình không (chế độ log: ai cũng "gửi" được để thử) */
export function canSendFrom(email: string, cfg: EmailConfig): boolean {
  if (cfg.mode === "log") return true;
  return cfg.domains.includes(emailDomain(email));
}
