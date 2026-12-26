"use client";

import { TourPackageField, type TourOption } from "./tour-package-field";
import { NationalitySelect } from "@/components/nationality-select";
import { useActionState, useState, type ReactNode } from "react";
import { keepValues } from "@/components/action-dialog";
import { paxOf } from "@/lib/domain/pax-range";
import { CustomerPicker, type CustomerOption, type CustomerPick } from "@/components/customer-picker";
import { MessageSquare, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { assignedTo } from "@/components/chat-link";
import { getChatPrefill, matchChatsByContact } from "@/app/actions/chat-link";
import { ChatPickerDialog } from "./chat-picker";
import type { LinkableChat } from "@/lib/integrations/link";
import { createRequest, lookupCustomer, type FormState } from "@/app/actions/requests";
import { Field, NativeSelect } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { TourCodeField, useTourCode } from "@/components/tour-code-field";
import { TravelDatesFields } from "@/components/travel-dates-fields";

interface SalesOpt {
  id: string;
  name: string;
  tag?: string;
  salesCode?: string;
}

const chatWhere = (c: LinkableChat) => `${c.channelName}${c.lastCustomerMessageAt ? `, ${new Date(c.lastCustomerMessageAt).toLocaleDateString("vi-VN")}` : ""}`;

export function NewRequestDialog({
  canAssign,
  sales,
  me,
  sources,
  today,
  hasChat = false,
  tours,
  customer,
  trigger,
  open,
  onOpenChange,
}: {
  canAssign: boolean;
  sales: SalesOpt[];
  me: Omit<SalesOpt, "name">;
  sources: string[];
  today: string;
  /** Đã nối Pancake → có ô chọn hội thoại */
  hasChat?: boolean;
  /** Tour / chương trình mẫu (khi bật báo giá) → ô Ref package chọn tour */
  tours?: TourOption[];
  /** Mở từ hồ sơ khách → chọn sẵn khách này */
  customer?: CustomerOption;
  trigger?: ReactNode;
  /** Điều khiển từ ngoài (thao tác nhanh ở thanh trên) — khi có thì không hiện nút */
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createRequest, {});
  const [pick, setPick] = useState<CustomerPick>(customer ? { kind: "existing", customer } : { kind: "none" });
  const [name, setName] = useState(customer?.name ?? "");
  const [nat, setNat] = useState({ key: 0, value: customer?.nationality ?? "" });
  const [salesId, setSalesId] = useState(canAssign ? "" : me.id);
  const [start, setStart] = useState("");
  const [days, setDays] = useState("");
  const [pax, setPax] = useState("");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [email, setEmail] = useState(customer?.email ?? "");
  const [source, setSource] = useState("");
  const [receivedAt, setReceivedAt] = useState(today);
  const [notes, setNotes] = useState("");
  const [returning, setReturning] = useState<{ name: string; trips: number } | null>(null);
  // Hội thoại Pancake gắn vào request khi tạo
  const [chat, setChat] = useState<{ id: string; label: string } | null>(null);
  const [chatMatch, setChatMatch] = useState<LinkableChat[]>([]);
  /** Chọn khách có sẵn → điền tên / SĐT / email / quốc tịch theo hồ sơ */
  const pickCustomer = (v: CustomerPick) => {
    setPick(v);
    setReturning(null);
    if (v.kind === "existing") {
      const c = v.customer;
      setName(c.name);
      setPhone(c.phone);
      setEmail(c.email);
      setNat((n) => ({ key: n.key + 1, value: c.nationality }));
    } else if (v.kind === "new" && v.name) setName(v.name);
  };
  const check = async () => {
    setReturning(pick.kind === "none" ? await lookupCustomer(phone, email) : null);
    if (hasChat) setChatMatch(await matchChatsByContact(phone, email));
  };
  /** Chọn hội thoại: điền các ô còn trống (tên, SĐT, email, nguồn, notes) + ngày khách nhắn đầu tiên */
  const pickChat = async (id: string) => {
    const r = await getChatPrefill(id);
    if (!r.prefill) return toast.error(r.error ?? "Không lấy được hội thoại");
    const p = r.prefill;
    setChat({ id: p.id, label: `${p.customerName || "Khách chưa rõ tên"} · ${p.channelName}` });
    setChatMatch([]);
    if (!name.trim() && p.customerName) setName(p.customerName);
    if (!phone.trim() && p.phone) setPhone(p.phone);
    if (!email.trim() && p.email) setEmail(p.email);
    if (!source && p.source) setSource(p.source);
    if (!notes.trim() && p.customerNotes) setNotes(p.customerNotes);
    if (p.receivedAt) setReceivedAt(p.receivedAt);
  };
  const e = state.fieldErrors ?? {};

  const s = canAssign ? sales.find((x) => x.id === salesId) : me;
  const code = useTourCode({ name, sales: s, start, days: Number(days) || 0, pax: paxOf(pax) });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open === undefined && (
        <DialogTrigger asChild>
          {trigger ?? (
            <Button size="sm">
              <Plus /> Request mới
            </Button>
          )}
        </DialogTrigger>
      )}
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Request mới</DialogTitle>
          <DialogDescription>Code tour được gợi ý tự động, có thể sửa.</DialogDescription>
        </DialogHeader>
        <form onSubmit={keepValues(action)} className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
          {hasChat && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm sm:col-span-2">
              <MessageSquare className="size-4 text-muted-foreground" />
              {chat ? (
                <>
                  <input type="hidden" name="chatId" value={chat.id} />
                  <span>Chat Pancake: <b>{chat.label}</b></span>
                  <Button type="button" variant="ghost" size="icon" className="ml-auto size-7" aria-label="Bỏ chọn hội thoại" onClick={() => setChat(null)}><X /></Button>
                </>
              ) : (
                <>
                  <span className="text-muted-foreground">Chat Pancake</span>
                  <ChatPickerDialog phone={phone} email={email} canAssign={canAssign} onPick={pickChat} />
                </>
              )}
            </div>
          )}
          <Field
            label="Khách hàng"
            htmlFor="customerPick"
            className="min-w-0 sm:col-span-2"
            info="Chọn khách có sẵn: request gắn vào hồ sơ đó, sửa tên / SĐT / email / quốc tịch bên dưới sẽ cập nhật hồ sơ. Không chọn: app tự ghép theo SĐT / email, không thấy thì tạo khách mới."
          >
            <CustomerPicker id="customerPick" value={pick} onChange={pickCustomer} newHint="tạo hồ sơ khách khi lưu request" />
          </Field>
          <Field label="Tên khách *" htmlFor="customerName" error={e.customerName} className="sm:col-span-2">
            <Input id="customerName" name="customerName" value={name} onChange={(ev) => setName(ev.target.value)} placeholder="Ms. Alice Walker" />
          </Field>
          {canAssign && (
            <Field label="Sales phụ trách" htmlFor="salesId" error={e.salesId}>
              <NativeSelect id="salesId" name="salesId" value={salesId} onChange={(ev) => setSalesId(ev.target.value)}>
                <option value="">— Chưa chia —</option>
                {sales.map((x) => (
                  <option key={x.id} value={x.id}>{x.name}</option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label="Nguồn" htmlFor="source">
            <NativeSelect id="source" name="source" value={source} onChange={(ev) => setSource(ev.target.value)}>
              <option value="">—</option>
              {sources.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </NativeSelect>
          </Field>
          {/* Ads ID: chỉ hỏi khi nguồn là quảng cáo; gắn chat Pancake thì tự lấy quảng cáo của hội thoại */}
          {/ads/i.test(source) && (
            <Field label="Ads ID" htmlFor="adId" error={e.adId} info="ID quảng cáo Facebook khách bấm để nhắn — để trống nếu gắn chat Pancake (tự lấy)">
              <Input id="adId" name="adId" className="font-mono" inputMode="numeric" />
            </Field>
          )}
          <Field label="Phone / WhatsApp" htmlFor="phone">
            <Input id="phone" name="phone" value={phone} onChange={(ev) => setPhone(ev.target.value)} onBlur={check} />
          </Field>
          <Field label="Email" htmlFor="email" error={e.email}>
            <Input id="email" name="email" type="email" value={email} onChange={(ev) => setEmail(ev.target.value)} onBlur={check} />
          </Field>
          {/* Khách đang nhắn trên Pancake: chat chưa gắn → gắn luôn; chat đã gắn request khác → cảnh báo tạo trùng */}
          {!chat && chatMatch.some((c) => !c.requestId) && (
            <div className="space-y-1.5 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm sm:col-span-2">
              {chatMatch.filter((c) => !c.requestId).map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Khách này đang nhắn trên Pancake: <b>{c.customerName ?? "khách"}</b> ({chatWhere(c)}) — chưa gắn request nào{c.locked && ` · ${assignedTo(c)}`}
                  </span>
                  {!c.locked && <Button type="button" size="sm" variant="outline" onClick={() => pickChat(c.id)}>Gắn</Button>}
                </div>
              ))}
            </div>
          )}
          {chatMatch.some((c) => c.requestId) && (
            <div className="space-y-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 sm:col-span-2 dark:bg-amber-500/10 dark:text-amber-100">
              {chatMatch.filter((c) => c.requestId).map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    ⚠ Khách này đang nhắn trên Pancake (<b>{c.customerName ?? "khách"}</b>, {chatWhere(c)}) và chat <b>đã gắn với request {c.requestCode || c.requestName}</b>
                    {c.requestStatus && ` · ${c.requestStatus}`}{c.requestSales && ` · sales ${c.requestSales}`} — kiểm tra trước khi tạo trùng
                  </span>
                  {c.requestHref && (
                    <Button asChild size="sm" variant="outline">
                      <a href={c.requestHref} target="_blank" rel="noreferrer">Mở request đó</a>
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
          {returning && pick.kind === "none" && (
            <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900 sm:col-span-2 dark:bg-violet-950/30 dark:text-violet-200">
              Khách cũ: <b>{returning.name}</b> — đã có {returning.trips} chuyến. Request mới sẽ được gắn vào hồ sơ khách này.
            </div>
          )}
          <Field label="Quốc tịch" htmlFor="nationality" error={e.nationality}>
            <NationalitySelect key={nat.key} id="nationality" defaultValue={nat.value} />
          </Field>
          <Field label="Ngày nhận" htmlFor="receivedAt">
            <Input id="receivedAt" name="receivedAt" type="date" value={receivedAt} onChange={(ev) => setReceivedAt(ev.target.value)} />
          </Field>
          <Field label="Số khách" htmlFor="pax" error={e.pax}>
            <Input id="pax" name="pax" value={pax} placeholder="2 hoặc 4-6" onChange={(ev) => setPax(ev.target.value)} />
          </Field>
          <TravelDatesFields className="sm:col-span-2" start={start} setStart={setStart} days={days} setDays={setDays} errors={e} />
          {tours ? (
            <TourPackageField tours={tours} days={Number(days) || undefined} error={e.tourProductId} />
          ) : (
            <Field label="Ref package" htmlFor="refPackage">
              <Input id="refPackage" name="refPackage" placeholder="5D4N" />
            </Field>
          )}
          <TourCodeField code={code} />
          <Field label="Notes của khách" htmlFor="customerNotes" className="sm:col-span-2">
            <Textarea id="customerNotes" name="customerNotes" rows={2} placeholder="Hanoi - Sapa - Halong…" value={notes} onChange={(ev) => setNotes(ev.target.value)} />
          </Field>
          {state.error && (
            <Alert variant="destructive" className="sm:col-span-2">
              <AlertDescription>{state.error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter className="sm:col-span-2">
            <Button type="submit" disabled={pending}>{pending ? "Đang lưu…" : "Tạo request"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
