"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, CircleX, Copy, Link2, Send } from "lucide-react";
import { toast } from "sonner";
import { shareQuote } from "@/app/actions/quotes";
import { MessageComposer } from "@/components/send-message-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useRun } from "@/components/use-run";
import type { MessageTemplate } from "@/lib/domain/message";
import { WarnBody, warnText, type QuoteWarn } from "./quote-warn";

/** Dữ liệu soạn tin gửi khách (server dựng sẵn ở trang báo giá) */
export interface QuoteMessaging {
  templates: MessageTemplate[];
  vars: Record<string, string>;
  phone?: string;
  email?: string;
  target: { requestId?: string; bookingId?: string };
}

/**
 * Bước 1 của "Gửi khách": kiểm tra (lỗi chặn + lưu ý) → khoá bản + tạo link.
 * Xong thì trang tải lại ở trạng thái Đã gửi và tự mở bước 2 (soạn tin có link) — xem QuoteMessageDialog.
 */
export function SendQuoteDialog({
  open, onOpenChange, revision, errors, warnings, summary, previewHref, onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  revision: number;
  errors: string[];
  warnings: QuoteWarn[];
  /** Giá / khách · tổng · số khách · số ngày · ngày đến của bản sắp khoá */
  summary: string;
  previewHref: string;
  onConfirm: () => Promise<boolean>;
}) {
  const [pending, start] = useRun();
  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Gửi RV{revision} cho khách</DialogTitle>
        </DialogHeader>
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-md bg-muted px-3 py-2 text-sm">
          <span className="font-medium">{summary}</span>
          <a href={previewHref} target="_blank" rel="noreferrer" className="shrink-0 font-medium text-primary underline-offset-2 hover:underline">Preview</a>
        </p>
        <ul className="space-y-1.5 text-sm">
          {errors.map((e) => (
            <li key={e} className="flex gap-2 text-destructive"><CircleX className="mt-0.5 size-4 shrink-0" />{e}</li>
          ))}
          {warnings.map((w) => (
            <li key={warnText(w)} className="flex gap-2 text-amber-800 dark:text-amber-200"><AlertTriangle className="mt-0.5 size-4 shrink-0" /><WarnBody w={w} /></li>
          ))}
          {errors.length === 0 && warnings.length === 0 && (
            <li className="flex gap-2 text-emerald-700 dark:text-emerald-300"><Check className="mt-0.5 size-4 shrink-0" />Đủ thông tin để gửi</li>
          )}
        </ul>
        {errors.length === 0 && (
          <p className="text-sm text-muted-foreground">RV{revision} sẽ được khoá để giữ đúng giá đã báo (muốn sửa phải tạo RV mới), rồi app tạo link chương trình và mở phần soạn tin.</p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>{errors.length ? "Đóng" : "Huỷ"}</Button>
          {errors.length === 0 && (
            <Button disabled={pending} onClick={() => start(async () => { if (await onConfirm()) onOpenChange(false); })}>
              <Send /> {pending ? "Đang gửi…" : "Khoá & soạn tin"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Soạn tin gửi khách cho 1 bản báo giá: tạo link chương trình nếu chưa có, điền {{program_link}}, giá / khách, hạn báo giá.
 * Không có quyền nhắn khách (messaging trống) thì chỉ hiện link để sao chép.
 */
export function QuoteMessageDialog({
  open, onOpenChange, quoteId, revision, token, onToken, messaging, vars,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  quoteId: string;
  revision: number;
  token?: string;
  onToken: (t: string) => void;
  messaging?: QuoteMessaging;
  /** Biến riêng của bản này (giá / khách, hạn, RV) */
  vars: Record<string, string>;
}) {
  const [copied, setCopied] = useState(false);
  const tried = useRef(false);
  // Mở là tạo link luôn (1 lần)
  useEffect(() => {
    if (!open || token || tried.current) return;
    tried.current = true;
    shareQuote(quoteId).then((r) => {
      if ("error" in r && r.error) toast.error(r.error);
      else if (r.token) onToken(r.token);
    });
  }, [open, token, quoteId, onToken]);
  const url = token && typeof window !== "undefined" ? `${window.location.origin}/p/${token}` : "";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Tin nhắn kèm link · RV{revision}</DialogTitle>
        </DialogHeader>
        <div className="flex gap-2">
          <Input readOnly aria-label="Link chương trình cho khách" value={url || "Đang tạo link…"} className="h-8 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <Button
            size="sm"
            variant="outline"
            disabled={!url}
            onClick={async () => {
              await navigator.clipboard?.writeText(url).catch(() => undefined);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check /> : <Copy />} {copied ? "Đã chép" : "Chép link"}
          </Button>
        </div>
        {messaging && messaging.templates.length > 0 && url ? (
          <MessageComposer
            key={url}
            templates={messaging.templates}
            vars={{ ...messaging.vars, ...vars, program_link: url }}
            stage="QUOTE"
            phone={messaging.phone}
            email={messaging.email}
            target={messaging.target}
            link={url}
            onSent={() => onOpenChange(false)}
          />
        ) : (
          url && <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><Link2 className="size-4" />Gửi link này qua WhatsApp / email.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
