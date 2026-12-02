"use client";

import { useMemo, useState } from "react";
import { Copy, Mail, MessageCircle, Send } from "lucide-react";
import { toast } from "sonner";
import { logMessage } from "@/app/actions/messages";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { mailtoLink, renderTemplate, whatsappLink, type MessageTemplate } from "@/lib/domain/message";
import { cn } from "@/lib/utils";

/**
 * Soạn tin gửi khách từ mẫu: chọn mẫu → sửa → mở WhatsApp / email (hoặc sao chép).
 * Bấm gửi là app ghi lại vào dòng Hoạt động. Mẫu hợp giai đoạn hiện tại được xếp lên đầu.
 */
export function SendMessageDialog({
  templates,
  vars,
  stage,
  phone,
  email,
  target,
  trigger,
  onSent,
}: {
  templates: MessageTemplate[];
  vars: Record<string, string>;
  stage: string;
  phone?: string;
  email?: string;
  target: { requestId?: string; bookingId?: string };
  trigger?: React.ReactNode;
  /** Gọi sau khi đã ghi lại tin (vd. đánh dấu invoice đã gửi) */
  onSent?: () => void;
}) {
  const sorted = useMemo(
    () => [...templates].sort((a, b) => Number(b.stage === stage) - Number(a.stage === stage) || a.sort - b.sort),
    [templates, stage],
  );
  const [open, setOpen] = useState(false);
  const [tplId, setTplId] = useState<string>("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  const choose = (t: MessageTemplate | undefined) => {
    setTplId(t?.id ?? "");
    setSubject(t?.subject ? renderTemplate(t.subject, vars) : "");
    setBody(t ? renderTemplate(t.body, vars) : "");
  };
  const missing = [...body.matchAll(/\[([a-z_]+)\]/g)].map((m) => m[1]);

  const send = async (channel: "WHATSAPP" | "EMAIL" | "COPY") => {
    if (!body.trim()) return toast.error("Tin trống");
    if (channel === "WHATSAPP") window.open(whatsappLink(phone, body), "_blank", "noopener");
    if (channel === "EMAIL") window.location.href = mailtoLink(email, subject, body);
    if (channel === "COPY") {
      await navigator.clipboard?.writeText(subject ? `${subject}\n\n${body}` : body).catch(() => undefined);
    }
    setBusy(true);
    const r = await logMessage({ ...target, templateId: tplId || undefined, channel, body: channel === "EMAIL" && subject ? `${subject}\n\n${body}` : body });
    setBusy(false);
    if ("error" in r && r.error) return toast.error(r.error);
    toast.success(channel === "COPY" ? "Đã sao chép và ghi lại" : "Đã ghi lại tin đã gửi");
    setOpen(false);
    onSent?.();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) choose(sorted.find((t) => t.stage === stage) ?? sorted[0]);
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant="outline" size="sm">
            <Send /> Gửi tin cho khách
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Gửi tin cho khách</DialogTitle>
          <DialogDescription>Chọn mẫu, sửa nếu cần rồi mở WhatsApp hoặc email. Tin sẽ được ghi vào Hoạt động.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Mẫu tin">
          {sorted.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={t.id === tplId}
              onClick={() => choose(t)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs transition-colors",
                t.id === tplId ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                t.stage === stage && t.id !== tplId && "border-primary/50",
              )}
            >
              {t.name}
            </button>
          ))}
          <button type="button" role="radio" aria-checked={!tplId} onClick={() => choose(undefined)} className={cn("rounded-full border border-dashed px-3 py-1 text-xs", !tplId && "border-primary")}>
            Tin trống
          </button>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="msg-subject">Tiêu đề (email)</Label>
          <Input id="msg-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="msg-body">Nội dung</Label>
          <Textarea id="msg-body" value={body} onChange={(e) => setBody(e.target.value)} rows={12} className="font-[inherit] text-sm" />
          {missing.length > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300">Chưa có dữ liệu cho: {[...new Set(missing)].join(", ")} — sửa trực tiếp trong nội dung.</p>
          )}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" disabled={busy} onClick={() => send("COPY")}>
            <Copy /> Sao chép
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy || !email} onClick={() => send("EMAIL")} title={email ? `Gửi tới ${email}` : "Khách chưa có email"}>
              <Mail /> Email
            </Button>
            <Button disabled={busy || !phone} onClick={() => send("WHATSAPP")} className="bg-emerald-600 text-white hover:bg-emerald-700" title={phone ? `WhatsApp ${phone}` : "Khách chưa có SĐT"}>
              <MessageCircle /> WhatsApp
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
