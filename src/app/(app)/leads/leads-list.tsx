"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, Link2, MessageSquareText, Paperclip, RotateCcw, UserPlus, X } from "lucide-react";
import { createLeadFromChat, linkChatToRequest, setChatIgnored, type LeadFormState } from "@/app/actions/leads";
import { Field, NativeSelect } from "@/components/form-field";
import { ToneBadge } from "@/components/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ChatLead } from "@/lib/integrations/leads";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import type { RequestStatus } from "@/lib/domain/types";

export interface LeadRow extends ChatLead {
  pancakeUrl?: string;
  defaultSource: string;
  customerMatch?: { name: string; kind: "LEAD" | "CUSTOMER"; booked: number };
  matches: { id: string; code: string; customerName: string; status: RequestStatus; receivedAt?: string; href: string }[];
  linkedHref?: string;
  linkedLabel?: string;
}

const STATUS: Record<ChatLead["status"], { label: string; tone: "blue" | "green" | "violet" | "gray" }> = {
  NEW: { label: "Mới", tone: "blue" },
  LEAD: { label: "Đã tạo request", tone: "green" },
  LINKED: { label: "Đã gắn request", tone: "violet" },
  IGNORED: { label: "Đã bỏ qua", tone: "gray" },
};

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const fmt = (iso?: string) => (iso ? timeFmt.format(new Date(iso)) : "");
const vnDate = (iso?: string) => (iso ? new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10) : undefined);

export function LeadsList({ rows, sales, sources, today, emptyText }: { rows: LeadRow[]; sales: { id: string; name: string }[]; sources: string[]; today: string; emptyText: string }) {
  const [creating, setCreating] = useState<LeadRow | null>(null);
  const [linking, setLinking] = useState<LeadRow | null>(null);
  if (rows.length === 0) return <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">{emptyText}</p>;
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <LeadCard key={r.id} r={r} onCreate={() => setCreating(r)} onLink={() => setLinking(r)} />
      ))}
      {creating && <CreateLeadDialog key={creating.id} r={creating} sales={sales} sources={sources} today={today} onClose={() => setCreating(null)} />}
      {linking && <LinkDialog key={linking.id} r={linking} onClose={() => setLinking(null)} />}
    </div>
  );
}

function LeadCard({ r, onCreate, onLink }: { r: LeadRow; onCreate: () => void; onLink: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  const st = STATUS[r.status];
  const lastCustomer = [...r.messages].reverse().find((m) => m.fromCustomer);
  const toggleIgnore = (ignored: boolean) =>
    start(async () => {
      const res = await setChatIgnored(r.id, ignored);
      if (res.error) setError(res.error);
      else router.refresh();
    });
  const actionable = r.status === "NEW" || r.status === "IGNORED";

  return (
    <Card className="gap-0 py-0">
      <CardContent className="space-y-2 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <b className="truncate">{r.customerName ?? "Khách chưa rõ tên"}</b>
              <ToneBadge t={st.tone}>{st.label}</ToneBadge>
              <ToneBadge t={r.type === "COMMENT" ? "amber" : "gray"}>{r.type === "COMMENT" ? "Comment" : "Inbox"}</ToneBadge>
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {r.channelName} · {r.customerMessageCount} tin của khách · gần nhất {fmt(r.lastCustomerMessageAt)}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {actionable && (
              <>
                <Button size="sm" onClick={onCreate}><UserPlus /> Tạo request</Button>
                <Button size="sm" variant="outline" onClick={onLink}><Link2 /> Gắn vào request</Button>
              </>
            )}
            {r.status === "NEW" && (
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => toggleIgnore(true)}><X /> Bỏ qua</Button>
            )}
            {r.status === "IGNORED" && (
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => toggleIgnore(false)}><RotateCcw /> Khôi phục</Button>
            )}
          </div>
        </div>

        {(r.phone || r.email) && (
          <div className="flex flex-wrap gap-x-4 text-sm">
            {r.phone && <span>📞 {r.phone}</span>}
            {r.email && <span>✉️ {r.email}</span>}
          </div>
        )}
        {r.type === "COMMENT" && r.postText && <p className="line-clamp-1 text-xs text-muted-foreground">Bài viết: {r.postText}</p>}
        <p className="line-clamp-3 whitespace-pre-wrap rounded-md bg-muted/50 px-3 py-2 text-sm">{lastCustomer?.body ?? r.snippet ?? (lastCustomer?.hasAttachment ? "📎 Tệp đính kèm" : "—")}</p>

        {actionable && r.matches.length > 0 && (
          <div className="rounded-md border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900 dark:bg-violet-950/30 dark:text-violet-200">
            Trùng SĐT / email với {r.customerMatch?.kind === "CUSTOMER" ? <><b>khách hàng</b> (đã đặt {r.customerMatch.booked} chuyến)</> : <b>lead</b>}{" "}
            <b>{r.customerMatch?.name}</b>: {r.matches.slice(0, 3).map((m, i) => (
              <span key={m.id}>{i > 0 && ", "}<Link href={m.href} className="font-mono underline">{m.code || m.customerName}</Link> ({REQUEST_STATUS_LABEL[m.status]})</span>
            ))}. Nếu cùng chuyến, nên <b>gắn vào request</b> thay vì tạo mới.
          </div>
        )}
        {(r.status === "LEAD" || r.status === "LINKED") && (
          <p className="text-xs text-muted-foreground">
            {r.status === "LEAD" ? "Đã tạo" : "Đã gắn vào"}{" "}
            {r.linkedHref ? <Link href={r.linkedHref} className="font-medium text-foreground underline">{r.linkedLabel}</Link> : r.linkedLabel}
            {r.handledByName && <> · {r.handledByName}</>} {fmt(r.handledAt)}
          </p>
        )}
        {r.status === "IGNORED" && r.handledByName && <p className="text-xs text-muted-foreground">Bỏ qua bởi {r.handledByName} {fmt(r.handledAt)}</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button type="button" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <MessageSquareText className="size-3.5" /> {open ? "Ẩn" : "Xem"} {r.messages.length} tin gần nhất
          </button>
          <Link href={r.linkedHref ? `${r.linkedHref}/chat` : `/leads/${r.id}`} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
            <MessageSquareText className="size-3.5" /> {r.linkedHref ? "Mở chat trong chuyến đi" : "Mở chat & trả lời"}
          </Link>
          {r.pancakeUrl && (
            <a href={r.pancakeUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
              <ExternalLink className="size-3.5" /> Mở trên Pancake
            </a>
          )}
        </div>
        {open && (
          <ol className="space-y-1.5 border-t pt-2">
            {r.messages.map((m, i) => (
              <li key={i} className={m.fromCustomer ? "mr-10" : "ml-10 text-right"}>
                <div className={`inline-block max-w-full rounded-lg px-3 py-1.5 text-left text-sm whitespace-pre-wrap ${m.fromCustomer ? "bg-muted" : "bg-primary/10"}`}>
                  {m.body}
                  {m.hasAttachment && <span className="ml-1 inline-flex items-center text-xs text-muted-foreground"><Paperclip className="size-3" /> tệp</span>}
                </div>
                <div className="text-[11px] text-muted-foreground">{m.fromCustomer ? m.senderName ?? "Khách" : m.senderName ?? "Trang"} · {fmt(m.sentAt)}</div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

function CreateLeadDialog({ r, sales, sources, today, onClose }: { r: LeadRow; sales: { id: string; name: string }[]; sources: string[]; today: string; onClose: () => void }) {
  const router = useRouter();
  const [state, action, pending] = useActionState<LeadFormState, FormData>(createLeadFromChat.bind(null, r.id), {});
  const [, startSubmit] = useTransition();
  useEffect(() => {
    if (state.ok) {
      router.refresh();
      onClose();
    }
  }, [state.ok, router, onClose]);
  const e = state.fieldErrors ?? {};
  const customerText = r.messages.filter((m) => m.fromCustomer && m.body).map((m) => m.body).join("\n").slice(0, 1500);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Tạo request từ Pancake</DialogTitle>
          <DialogDescription>Thông tin điền sẵn từ hội thoại — kiểm tra lại rồi chọn sales phụ trách. Sales được gán sẽ nhận thông báo.</DialogDescription>
        </DialogHeader>
        {state.error && (
          <Alert variant="destructive"><AlertDescription>{state.error}</AlertDescription></Alert>
        )}
        {r.matches.length > 0 && (
          <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900 dark:bg-violet-950/30 dark:text-violet-200">
            {r.customerMatch?.kind === "CUSTOMER" ? "Khách hàng cũ" : "Lead cũ"} <b>{r.customerMatch?.name}</b> — request mới sẽ gắn vào hồ sơ này. Nếu là cùng chuyến, đóng form và chọn <b>Gắn vào request</b>.
          </div>
        )}
        {/* Gửi bằng onSubmit (không dùng form action) để form không bị xoá trắng khi có lỗi */}
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            const fd = new FormData(ev.currentTarget);
            startSubmit(() => action(fd));
          }}
        >
          <Field label="Tên khách *" htmlFor="lead-name" error={e.customerName} className="sm:col-span-2">
            <Input id="lead-name" name="customerName" defaultValue={r.customerName ?? ""} />
          </Field>
          <Field label="Sales phụ trách *" htmlFor="lead-sales" error={e.salesId}>
            <NativeSelect id="lead-sales" name="salesId" defaultValue="">
              <option value="">— Chọn sales —</option>
              {sales.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Nguồn" htmlFor="lead-source">
            <NativeSelect id="lead-source" name="source" defaultValue={r.defaultSource}>
              <option value="">—</option>
              {sources.map((x) => <option key={x}>{x}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Phone / WhatsApp" htmlFor="lead-phone">
            <Input id="lead-phone" name="phone" defaultValue={r.phone ?? ""} />
          </Field>
          <Field label="Email" htmlFor="lead-email" error={e.email}>
            <Input id="lead-email" name="email" type="email" defaultValue={r.email ?? ""} />
          </Field>
          <Field label="Quốc tịch" htmlFor="lead-nat">
            <Input id="lead-nat" name="nationality" />
          </Field>
          <Field label="Ngày nhận" htmlFor="lead-received" error={e.receivedAt}>
            <Input id="lead-received" name="receivedAt" type="date" defaultValue={vnDate(r.firstCustomerMessageAt) ?? today} />
          </Field>
          <Field label="Ngày đi khách ghi (tự do)" htmlFor="lead-when">
            <Input id="lead-when" name="travelDateText" placeholder="April 19 to 25…" />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Số khách" htmlFor="lead-pax" error={e.pax}>
              <Input id="lead-pax" name="pax" inputMode="numeric" />
            </Field>
            <Field label="Số ngày" htmlFor="lead-days" error={e.days}>
              <Input id="lead-days" name="days" inputMode="numeric" />
            </Field>
          </div>
          <Field label="Notes của khách" htmlFor="lead-cnotes" hint="Lấy từ tin nhắn của khách" className="sm:col-span-2">
            <Textarea id="lead-cnotes" name="customerNotes" rows={4} defaultValue={customerText} />
          </Field>
          <Field label="Ghi chú nội bộ" htmlFor="lead-lnotes" className="sm:col-span-2">
            <Textarea id="lead-lnotes" name="leadNotes" rows={2} defaultValue={`Lead từ Pancake (${r.channelName}, ${r.type === "COMMENT" ? "comment" : "inbox"})`} />
          </Field>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>Huỷ</Button>
            <Button type="submit" disabled={pending}>{pending ? "Đang tạo…" : "Tạo request & giao sales"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LinkDialog({ r, onClose }: { r: LeadRow; onClose: () => void }) {
  const router = useRouter();
  const [ref, setRef] = useState(r.matches[0]?.code ?? "");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const submit = (value: string) =>
    start(async () => {
      const res = await linkChatToRequest(r.id, value);
      if (res.error) setError(res.error);
      else {
        router.refresh();
        onClose();
      }
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Gắn vào request có sẵn</DialogTitle>
          <DialogDescription>Dùng khi khách đã có request (khách cũ nhắn lại, hoặc đã tạo từ kênh khác).</DialogDescription>
        </DialogHeader>
        {r.matches.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Gợi ý (trùng SĐT / email)</p>
            {r.matches.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={pending}
                onClick={() => submit(m.id)}
                className="flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted"
              >
                <span><span className="font-mono">{m.code || "—"}</span> · {m.customerName}</span>
                <span className="text-xs text-muted-foreground">{REQUEST_STATUS_LABEL[m.status]}</span>
              </button>
            ))}
          </div>
        )}
        <form
          className="space-y-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            submit(ref);
          }}
        >
          <Field label="Code request hoặc link request" htmlFor="link-ref" error={error}>
            <Input id="link-ref" value={ref} onChange={(ev) => setRef(ev.target.value)} className="font-mono" placeholder="2412-HN-EMMA-5D" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Huỷ</Button>
            <Button type="submit" disabled={pending || !ref.trim()}>Gắn</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
