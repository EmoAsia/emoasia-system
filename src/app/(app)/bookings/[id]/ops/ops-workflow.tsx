"use client";

import { useState } from "react";
import { Check, Copy, Mail, MessageCircle, Send } from "lucide-react";
import { toast } from "sonner";
import { sendSupplierEmail } from "@/app/actions/email";
import { createSupplierRequest, setFinalConfirmation, setOpsOwner } from "@/app/actions/ops";
import { useEmailCaps } from "@/components/email-context";
import { SEND_UNKNOWN } from "@/components/send-message-dialog";
import { NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { mailtoLink, whatsappLink } from "@/lib/domain/message";

/** Chọn điều hành phụ trách booking */
export function OpsOwnerSelect({ bookingId, value, options, disabled }: { bookingId: string; value?: string; options: { id: string; name: string }[]; disabled?: boolean }) {
  const [pending, start] = useRun();
  return (
    <NativeSelect
      aria-label="Điều hành phụ trách"
      className="h-8 w-48"
      value={value ?? ""}
      disabled={disabled || pending}
      onChange={(e) =>
        start(async () => {
          const r = await setOpsOwner(bookingId, e.target.value || null);
          if (r.error) toast.error(r.error);
          else toast.success("Đã phân công");
        })
      }
    >
      <option value="">— Chưa phân công —</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </NativeSelect>
  );
}

/** Đánh dấu đã / chưa gửi xác nhận cuối cho khách */
export function FinalConfirmationToggle({ bookingId, sent, disabled }: { bookingId: string; sent: boolean; disabled?: boolean }) {
  const [pending, start] = useRun();
  return (
    <Button
      size="sm"
      variant={sent ? "ghost" : "outline"}
      disabled={disabled || pending}
      onClick={() => start(async () => { const r = await setFinalConfirmation(bookingId, !sent); if (r.error) toast.error(r.error); })}
    >
      {sent ? "Bỏ đánh dấu" : "Đánh dấu đã gửi"}
    </Button>
  );
}

/**
 * Gửi yêu cầu đặt dịch vụ cho 1 nhà cung cấp: tạo link xác nhận + tin nhắn soạn sẵn,
 * rồi mở Zalo / WhatsApp / email hoặc sao chép.
 */
export function SupplierRequestButton({ bookingId, supplierKey, supplierName, count, resend, open: openProp, onOpenChange }: { bookingId: string; supplierKey: string; supplierName: string; count: number; resend?: boolean; /** Mở từ menu ⋯ của dòng: không hiện nút */ open?: boolean; onOpenChange?: (o: boolean) => void }) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (o: boolean) => { setOpenState(o); onOpenChange?.(o); };
  const [pending, start] = useRun();
  const [data, setData] = useState<{ message: string; link: string; phone?: string; email?: string; requestId?: string } | null>(null);
  const [text, setText] = useState("");
  // Gửi email từ app (docs/EMAIL.md)
  const mail = useEmailCaps();
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [sending, setSending] = useState(false);
  const sendMail = async () => {
    if (!data?.requestId) return;
    setSending(true);
    const r = await sendSupplierEmail({ bookingId, supplierRequestId: data.requestId, to, cc, subject, body: text }).catch(() => ({ error: SEND_UNKNOWN }) as Awaited<ReturnType<typeof sendSupplierEmail>>);
    setSending(false);
    if (r.error) return toast.error(r.error);
    if (r.notice) toast.warning(r.notice);
    toast.success(r.status === "LOGGED" ? "Chế độ thử: đã ghi lại, không gửi email" : "Đã gửi email cho nhà cung cấp");
    setOpen(false);
    setData(null);
  };
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setData(null);
      }}
    >
      {openProp === undefined && <DialogTrigger asChild>
        <Button size="sm" variant={resend ? "outline" : "default"}><Send /> {resend ? "Gửi lại" : `Gửi yêu cầu (${count})`}</Button>
      </DialogTrigger>}
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Gửi yêu cầu đặt dịch vụ · {supplierName}</DialogTitle>
          <DialogDescription>{count} dịch vụ chuyển sang “Đã gửi yêu cầu”. NCC mở link để xác nhận, giữ chỗ hoặc báo hết chỗ, không cần tài khoản.</DialogDescription>
        </DialogHeader>
        {!data ? (
          <DialogFooter>
            <Button
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await createSupplierRequest(bookingId, supplierKey);
                  if (r.error || !r.message || !r.link) {
                    toast.error(r.error ?? "Không tạo được yêu cầu");
                    return;
                  }
                  setData({ message: r.message, link: r.link, phone: r.phone, email: r.email, requestId: r.requestId });
                  setText(r.message);
                  setTo(r.email ?? "");
                  setCc("");
                  setSubject(`EmoAsia Travel - Yêu cầu đặt dịch vụ - ${supplierName}`);
                })
              }
            >
              <Send /> {pending ? "Đang tạo…" : "Tạo yêu cầu & tin nhắn"}
            </Button>
          </DialogFooter>
        ) : (
          <>
            {mail.on && data.requestId && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="sup-to">Gửi tới (email)</Label>
                  <Input id="sup-to" type="text" inputMode="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="email@ncc.com" />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="sup-cc">CC</Label>
                  <Input id="sup-cc" type="text" inputMode="email" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Cách nhau dấu phẩy" />
                </div>
                <div className="grid gap-1.5 sm:col-span-2">
                  <Label htmlFor="sup-subject">Tiêu đề</Label>
                  <Input id="sup-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
                </div>
              </div>
            )}
            <Textarea aria-label="Tin nhắn gửi nhà cung cấp" value={text} onChange={(e) => setText(e.target.value)} rows={12} className="text-sm" />
            <p className="text-xs text-muted-foreground">Link xác nhận: <span className="font-mono">{data.link}</span></p>
            <DialogFooter className="gap-2 sm:justify-between">
              <Button variant="ghost" onClick={copy}>{copied ? <Check /> : <Copy />} {copied ? "Đã chép" : "Sao chép"}</Button>
              <div className="flex flex-wrap gap-2">
                {data.phone && (
                  <Button
                    variant="outline"
                    onClick={async () => {
                      await copy();
                      window.open(`https://zalo.me/${data.phone!.replace(/\D/g, "")}`, "_blank", "noopener");
                      toast.info("Đã chép tin — dán vào Zalo");
                    }}
                  >
                    Zalo
                  </Button>
                )}
                {mail.on && data.requestId ? (
                  <Button variant="outline" disabled={sending || !to.trim()} onClick={sendMail} title={mail.mode === "log" ? "Chế độ thử: chỉ ghi lại, không gửi" : `Gửi từ ${mail.from}`}>
                    <Mail /> {sending ? "Đang gửi…" : mail.mode === "log" ? "Gửi email (thử)" : "Gửi email"}
                  </Button>
                ) : (
                  data.email && <Button variant="outline" onClick={() => (window.location.href = mailtoLink(data.email, `EmoAsia Travel - Yêu cầu đặt dịch vụ - ${supplierName}`, text))}><Mail /> Email</Button>
                )}
                {data.phone && (
                  <Button className="bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => window.open(whatsappLink(data.phone, text, "VN"), "_blank", "noopener")}>
                    <MessageCircle /> WhatsApp
                  </Button>
                )}
              </div>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
