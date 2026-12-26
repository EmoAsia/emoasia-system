"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useMemo, useState } from "react";
import { Copy, Link2, Mail, MessageCircle, MessageSquareText } from "lucide-react";
import { toast } from "sonner";
import { sendTripEmail } from "@/app/actions/email";
import { logMessage } from "@/app/actions/messages";
import { createBookingLink } from "@/app/actions/ops-docs";
import { useEmailCaps } from "@/components/email-context";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { DocMode } from "@/lib/domain/invoice";
import { insertLink, mailtoLink, renderTemplate, unfilledVars, whatsappLink, type MessageTemplate } from "@/lib/domain/message";
import { cn } from "@/lib/utils";

/** Mất kết nối giữa chừng: thư có thể đã đi — nhắc xem lại trước khi gửi lần nữa */
export const SEND_UNKNOWN = "Mất kết nối khi gửi — xem mục Đã gửi trong Gmail trước khi gửi lại";

type Target = { requestId?: string; bookingId?: string; /** Gửi invoice: dạng khách nhận */ docMode?: DocMode };

/**
 * Phần soạn tin (chọn mẫu → sửa → mở WhatsApp / email / sao chép), dùng trong hộp thoại gửi tin
 * và bước 2 của hộp thoại gửi báo giá. Bấm gửi là app ghi lại vào dòng Hoạt động.
 */
export function MessageComposer({
  templates,
  vars,
  stage,
  phone,
  email,
  target,
  link,
  onSent,
}: {
  templates: MessageTemplate[];
  vars: Record<string, string>;
  stage: string;
  phone?: string;
  email?: string;
  target: Target;
  /** Link cần có trong tin (link chương trình): chưa có trong nội dung thì hiện nút chèn */
  link?: string;
  onSent?: () => void;
}) {
  const sorted = useMemo(
    () => [...templates].sort((a, b) => Number(b.stage === stage) - Number(a.stage === stage) || a.sort - b.sort),
    [templates, stage],
  );
  const first = sorted.find((t) => t.stage === stage) ?? sorted[0];
  // Có link (gửi báo giá): mẫu chưa có {{program_link}} thì tự chèn link
  const fill = (t: MessageTemplate) => {
    const b = renderTemplate(t.body, vars);
    return link && !b.includes(link) ? insertLink(b, link) : b;
  };
  const [tplId, setTplId] = useState<string>(first?.id ?? "");
  const [subject, setSubject] = useState(first?.subject ? renderTemplate(first.subject, vars) : "");
  const [body, setBody] = useState(first ? fill(first) : "");
  const [busy, setBusy] = useState(false);
  // Gửi email từ app (docs/EMAIL.md): có ô người nhận; không thì nút Email mở ứng dụng email (mailto)
  const mail = useEmailCaps();
  const [to, setTo] = useState(email ?? "");
  const [cc, setCc] = useState("");

  const choose = (t: MessageTemplate | undefined) => {
    setTplId(t?.id ?? "");
    setSubject(t?.subject ? renderTemplate(t.subject, vars) : "");
    setBody(t ? fill(t) : "");
  };
  const missing = unfilledVars(`${subject}\n${body}`);
  const needLink = !!link && !body.includes(link);
  // Mẫu có link xác nhận cuối mà booking chưa bật link → bật ngay tại đây
  const needVoucher = !!target.bookingId && body.includes("[voucher_link]");
  const addVoucher = async () => {
    setBusy(true);
    const r = await createBookingLink(target.bookingId!, "voucher").catch(() => ({ error: "Mất kết nối, thử lại" }));
    setBusy(false);
    if (!("token" in r) || !r.token) return void toast.error(("error" in r && r.error) || "Không tạo được link");
    setBody((x) => x.replaceAll("[voucher_link]", `${window.location.origin}/v/${r.token}`));
  };

  const sendEmail = async () => {
    if (!body.trim()) return toast.error("Tin trống");
    if (!subject.trim()) return toast.error("Nhập tiêu đề");
    if (missing.length) return toast.error(`Tin còn chỗ trống: ${missing.join(", ")}`);
    setBusy(true);
    const r = await sendTripEmail({ ...target, templateId: tplId || undefined, to, cc, subject, body }).catch(() => ({ error: SEND_UNKNOWN }) as Awaited<ReturnType<typeof sendTripEmail>>);
    setBusy(false);
    if (r.error) return toast.error(r.error);
    if (r.notice) toast.warning(r.notice);
    toast.success(r.status === "LOGGED" ? "Chế độ thử: đã ghi lại, không gửi email" : "Đã gửi email");
    onSent?.();
  };

  const send = async (channel: "WHATSAPP" | "EMAIL" | "COPY") => {
    if (!body.trim()) return toast.error("Tin trống");
    if (missing.length && !(await confirmDialog(`Tin còn chỗ trống: ${missing.join(", ")}. Vẫn tiếp tục?`, "Tiếp tục"))) return;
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
    onSent?.();
  };

  return (
    <>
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
      {mail.on && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="msg-to">Gửi tới (email)</Label>
            <Input id="msg-to" type="text" inputMode="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="email@khach.com" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="msg-cc">CC</Label>
            <Input id="msg-cc" type="text" inputMode="email" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Cách nhau dấu phẩy" />
          </div>
        </div>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="msg-subject">Tiêu đề (email)</Label>
        <Input id="msg-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
      </div>
      <div className="grid gap-1.5">
        <div className="flex items-center gap-2">
          <Label htmlFor="msg-body">Nội dung</Label>
          {needVoucher && <Button type="button" variant="outline" size="sm" className="ml-auto h-7" disabled={busy} onClick={addVoucher}><Link2 /> Tạo link xác nhận cuối</Button>}
          {needLink && (
            <Button type="button" variant="outline" size="sm" className="ml-auto h-7" onClick={() => setBody((b) => insertLink(b, link!))}>
              <Link2 /> Chèn link
            </Button>
          )}
        </div>
        <Textarea id="msg-body" value={body} onChange={(e) => setBody(e.target.value)} rows={12} className="font-[inherit] text-sm" />
        {needLink && <p className="text-xs text-amber-700 dark:text-amber-300">Tin chưa có link chương trình.</p>}
        {missing.length > 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-300">Còn chỗ trống: {missing.join(", ")}. Điền vào chỗ có dấu [ ] trước khi gửi.</p>
        )}
      </div>
      <DialogFooter className="gap-2 sm:justify-between">
        <Button variant="ghost" disabled={busy} onClick={() => send("COPY")}>
          <Copy /> Sao chép
        </Button>
        <div className="flex flex-wrap gap-2">
          {mail.on ? (
            <Button variant="outline" disabled={busy || !to.trim()} onClick={sendEmail} title={mail.mode === "log" ? "Chế độ thử: chỉ ghi lại, không gửi" : `Gửi từ ${mail.from}`}>
              <Mail /> {busy ? "Đang gửi…" : mail.mode === "log" ? "Gửi email (thử)" : "Gửi email"}
            </Button>
          ) : (
            <Button variant="outline" disabled={busy || !email} onClick={() => send("EMAIL")} title={email ? `Gửi tới ${email}` : "Khách chưa có email"}>
              <Mail /> Email
            </Button>
          )}
          <Button disabled={busy || !phone} onClick={() => send("WHATSAPP")} className="bg-emerald-600 text-white hover:bg-emerald-700" title={phone ? `WhatsApp ${phone}` : "Khách chưa có SĐT"}>
            <MessageCircle /> WhatsApp
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

/** Soạn tin gửi khách từ mẫu: mẫu hợp giai đoạn hiện tại được xếp lên đầu. */
export function SendMessageDialog({
  templates,
  vars,
  stage,
  phone,
  email,
  target,
  trigger,
  open: openProp,
  onOpenChange,
  onSent,
}: {
  templates: MessageTemplate[];
  vars: Record<string, string>;
  stage: string;
  phone?: string;
  email?: string;
  target: Target;
  trigger?: React.ReactNode;
  /** Điều khiển từ ngoài (mở sau khi lưu xong) — khi có thì không hiện nút */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Gọi sau khi đã ghi lại tin (vd. đánh dấu invoice đã gửi) */
  onSent?: () => void;
}) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (o: boolean) => { setOpenState(o); onOpenChange?.(o); };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {openProp === undefined && <DialogTrigger asChild>
        {trigger ?? (
          <Button variant="outline" size="sm">
            <MessageSquareText /> <span>Tin nhắn<span className="max-sm:hidden"> mẫu</span></span>
          </Button>
        )}
      </DialogTrigger>}
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Tin nhắn mẫu</DialogTitle>
          <DialogDescription>Chọn mẫu, sửa nếu cần rồi gửi email, mở WhatsApp hoặc sao chép. Tin sẽ được ghi vào Activity log.</DialogDescription>
        </DialogHeader>
        {open && (
          <MessageComposer
            templates={templates}
            vars={vars}
            stage={stage}
            phone={phone}
            email={email}
            target={target}
            onSent={() => {
              setOpen(false);
              onSent?.();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
