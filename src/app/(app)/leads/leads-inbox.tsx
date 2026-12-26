"use client";

import { InfoTip } from "@/components/info-tip";
import { NationalitySelect } from "@/components/nationality-select";
import { CustomerPicker, type CustomerPick } from "@/components/customer-picker";
import { TravelDatesFields } from "@/components/travel-dates-fields";
import { TourCodeField, useTourCode } from "@/components/tour-code-field";
import { TourPackageField, type TourOption } from "../requests/tour-package-field";
import { lookupCustomer } from "@/app/actions/requests";
import { paxOf } from "@/lib/domain/pax-range";
import { useEffect, useId, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft, ChevronDown, ExternalLink, Inbox, Link2, MessageCircle, MessagesSquare, PartyPopper, Phone, RotateCcw, Search, SquarePen, UserRound, X,
} from "lucide-react";
import { createLeadFromChat, linkChatToRequest, setChatIgnored } from "@/app/actions/leads";
import { ChatThread, type ChatTemplateOption } from "@/components/chat-thread";
import { Field, NativeSelect } from "@/components/form-field";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { ChatConversationView } from "@/lib/integrations/chat";
import type { ChatLeadStatus } from "@/lib/integrations/leads";
import type { ChatTag } from "@/lib/integrations/tags";
import { cn } from "@/lib/utils";

type StatusFilter = "NEW" | "DONE" | "IGNORED" | "ALL";

export interface InboxItem {
  id: string;
  href: string;
  name: string;
  initials: string;
  tone: string;
  time: string;
  snippet: string;
  /** Tin cuối là của khách (chưa ai trả lời) */
  awaiting: boolean;
  type: string;
  status: ChatLeadStatus;
  requestCode?: string;
  hasContact: boolean;
  /** Người được gán trên Pancake */
  assignee?: string;
  /** Khách bấm quảng cáo để nhắn */
  fromAd: boolean;
  /** Tag trên Pancake */
  tags: ChatTag[];
  search: string;
}

export interface LeadDetail {
  id: string;
  status: ChatLeadStatus;
  type: string;
  channelName: string;
  customerName: string;
  phone: string;
  email: string;
  /** SĐT / email tìm thấy trong tin của khách (gợi ý điền) */
  phones: string[];
  emails: string[];
  defaultSource: string;
  /** Ads ID của quảng cáo gần nhất (rỗng nếu không đến từ quảng cáo) */
  adId: string;
  adName?: string;
  /** Tag trên Pancake */
  tags: ChatTag[];
  /** Tag chương trình, vd. 7D6N - NC (điền sẵn ô Ref package) + số ngày của tag */
  tagRef?: string;
  tagDays?: number;
  receivedAt: string;
  customerNotes: string;
  match?: {
    name: string;
    kind: "LEAD" | "CUSTOMER";
    booked: number;
    requests: { id: string; code: string; name: string; status: string; date?: string; href: string }[];
  };
  linked?: { href: string; chatHref: string; code: string; name: string; status: string; salesName?: string };
  /** Người được gán trên Pancake */
  assignees: string[];
  /** Sales chọn sẵn: người được gán trên Pancake đã ghép với người dùng thuộc team Sales */
  suggestedSalesId?: string;
  handledBy?: string;
  handledAt?: string;
  conv: ChatConversationView;
  pancakeUrl?: string;
  canReply: boolean;
  /** Feature flag chatReply đang tắt */
  replyOff?: boolean;
  outside24h: boolean;
  hoursSince?: number;
  templates: ChatTemplateOption[];
  prevHref?: string;
  nextHref?: string;
  /** Mở tiếp sau khi xử lý xong hội thoại này */
  afterHref: string;
  /** Địa chỉ của chính hội thoại này (hoàn tác bỏ qua) */
  selfHref: string;
}

interface SalesOpt {
  id: string;
  name: string;
  /** Tag / mã sales trong code tour */
  tag?: string;
  salesCode?: string;
  load: number;
}

const STATUS_LABEL: Record<StatusFilter, string> = { NEW: "Mới", DONE: "Đã xử lý", IGNORED: "Bỏ qua", ALL: "Tất cả" };
const TYPE_LABEL: Record<string, string> = { ALL: "Tất cả", INBOX: "Inbox", COMMENT: "Comment" };

export function LeadsInbox({
  items, detail, selectedId, hasChannel, status, type, counts, filterHrefs, closeHref, sales, sources, selfOnly = false, pulse, tours,
}: {
  items: InboxItem[];
  detail?: LeadDetail;
  selectedId?: string;
  hasChannel: boolean;
  status: StatusFilter;
  type: string;
  counts: Record<StatusFilter, number>;
  /** Hội thoại mới hôm nay · chưa xử lý, khách chờ quá 2 giờ */
  pulse?: { newToday: number; waiting: number };
  filterHrefs: { status: Record<StatusFilter, string>; type: Record<string, string> };
  closeHref: string;
  sales: SalesOpt[];
  sources: string[];
  /** Sales tự nhận lead của mình: request giao cho chính mình, không có ô chọn sales */
  selfOnly?: boolean;
  /** Tour mẫu (khi bật báo giá) → ô Ref package chọn tour */
  tours?: TourOption[];
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [panelOpen, setPanelOpen] = useState(false);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? items.filter((i) => i.search.includes(t)) : items;
  }, [items, q]);

  // Phím tắt: J / K chuyển hội thoại (khi không gõ chữ)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      const k = e.key.toLowerCase();
      const to = k === "j" ? (detail ? detail.nextHref : items[0]?.href) : k === "k" ? detail?.prevHref : undefined;
      if (to) {
        e.preventDefault();
        router.push(to, { scroll: false });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, items, router]);

  const selected = !!selectedId;
  const panel = detail && <LeadPanel key={detail.id} d={detail} sales={sales} sources={sources} selfOnly={selfOnly} tours={tours} />;
  const actionLabel = detail?.status === "NEW" || detail?.status === "IGNORED" ? "Tạo request" : "Thông tin";

  return (
    <div className="grid h-[calc(100svh-6.5rem)] min-h-0 grid-cols-1 md:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_360px]">
      {/* ---------- Cột 1: danh sách hội thoại ---------- */}
      <aside aria-label="Danh sách hội thoại" className={cn("min-h-0 flex-col border-r bg-card", selected ? "hidden md:flex" : "flex")}>
        <div className="space-y-2 border-b p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm tên, SĐT, nội dung…" aria-label="Tìm hội thoại" className="pl-8" />
          </div>
          <nav aria-label="Lọc theo trạng thái" className="grid grid-cols-4 gap-0.5 rounded-lg bg-muted p-0.5 text-xs">
            {(Object.keys(STATUS_LABEL) as StatusFilter[]).map((s) => (
              <Link
                key={s}
                href={filterHrefs.status[s]}
                scroll={false}
                aria-current={status === s ? "page" : undefined}
                className={cn("rounded-md px-1 py-1 text-center whitespace-nowrap", status === s ? "bg-card font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
              >
                {STATUS_LABEL[s]} <span className="tabular-nums">{counts[s]}</span>
              </Link>
            ))}
          </nav>
          {pulse && (
            <p className="flex flex-wrap gap-x-3 px-1 text-xs text-muted-foreground">
              <span>Hôm nay <b className="text-foreground tabular-nums">{pulse.newToday}</b> hội thoại mới</span>
              <Link href={filterHrefs.status.NEW} scroll={false} className={cn("hover:underline", pulse.waiting > 0 && "font-medium text-amber-700 dark:text-amber-300")}>
                {pulse.waiting} chờ trả lời quá 2 giờ
              </Link>
            </p>
          )}
          <nav aria-label="Lọc theo loại" className="flex gap-3 px-1 text-xs">
            {Object.keys(TYPE_LABEL).map((t) => (
              <Link
                key={t}
                href={filterHrefs.type[t]}
                scroll={false}
                aria-current={type === t ? "page" : undefined}
                className={cn(type === t ? "font-medium text-foreground underline underline-offset-4" : "text-muted-foreground hover:text-foreground")}
              >
                {TYPE_LABEL[t]}
              </Link>
            ))}
          </nav>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {shown.map((i) => (
            <li key={i.id}>
              <Link
                href={i.href}
                scroll={false}
                aria-current={i.id === selectedId ? "true" : undefined}
                className={cn(
                  "flex gap-3 border-b px-3 py-2.5 transition-colors hover:bg-muted/60",
                  i.id === selectedId && "bg-primary/10 hover:bg-primary/10",
                )}
              >
                <span className={cn("relative mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold", i.tone)}>
                  {i.initials}
                  {i.type === "COMMENT" && (
                    <span className="absolute -right-0.5 -bottom-0.5 rounded-full bg-card p-0.5" title="Comment">
                      <MessageCircle className="size-3 text-amber-700" />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={cn("truncate text-sm", i.awaiting && i.status === "NEW" ? "font-semibold" : "font-medium")}>{i.name}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{i.time}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className={cn("line-clamp-1 flex-1 text-xs", i.awaiting && i.status === "NEW" ? "text-foreground" : "text-muted-foreground")}>{i.snippet}</span>
                    {i.awaiting && i.status === "NEW" && <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Chờ trả lời" />}
                  </span>
                  {(i.status !== "NEW" || i.hasContact || i.assignee || i.fromAd || i.tags.length > 0) && (
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      {i.status === "LEAD" && <ToneBadge t="green" className="h-4 px-1.5 text-[10px]">Request {i.requestCode}</ToneBadge>}
                      {i.status === "LINKED" && <ToneBadge t="violet" className="h-4 px-1.5 text-[10px]">Gắn {i.requestCode}</ToneBadge>}
                      {i.status === "IGNORED" && <ToneBadge t="gray" className="h-4 px-1.5 text-[10px]">Đã bỏ qua</ToneBadge>}
                      {i.fromAd && <ToneBadge t="blue" className="h-4 px-1.5 text-[10px]">Ads</ToneBadge>}
                      {i.tags.map((t) => <TagChip key={t.id} t={t} />)}
                      {i.hasContact && <span className="inline-flex items-center gap-0.5"><Phone className="size-3" /> có liên hệ</span>}
                      {i.assignee && <span className="inline-flex min-w-0 items-center gap-0.5" title="Người được gán trên Pancake"><UserRound className="size-3 shrink-0" /> <span className="truncate">{i.assignee}</span></span>}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          ))}
          {shown.length === 0 && (
            <li className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm text-muted-foreground">
              {q ? (
                <>Không thấy hội thoại khớp “{q}”.</>
              ) : status === "NEW" && hasChannel ? (
                <>
                  <PartyPopper className="size-6 text-primary" />
                  Không còn tin mới cần xử lý.
                </>
              ) : (
                <>Không có hội thoại nào.</>
              )}
            </li>
          )}
        </ul>
      </aside>

      {/* ---------- Cột 2: chat ---------- */}
      <section aria-label="Tin nhắn" className={cn("min-h-0 min-w-0 flex-col", selected ? "flex" : "hidden md:flex")}>
        {detail ? (
          <ChatThread
            key={detail.id}
            fill
            conv={detail.conv}
            canReply={detail.canReply}
            canSync
            outside24h={detail.outside24h}
            hoursSince={detail.hoursSince}
            templates={detail.templates}
            pancakeUrl={detail.pancakeUrl}
            sendDisabledReason={detail.replyOff ? "Gửi tin từ app đang tắt (Quản trị › Tính năng) — trả lời khách trên Pancake." : undefined}
            headerStart={
              <Button asChild size="icon" variant="ghost" className="md:hidden" aria-label="Về danh sách">
                <Link href={closeHref} scroll={false}><ArrowLeft /></Link>
              </Button>
            }
            headerEnd={
              <Button size="sm" variant={actionLabel === "Tạo request" ? "default" : "outline"} className="xl:hidden" onClick={() => setPanelOpen(true)}>
                <SquarePen /> {actionLabel}
              </Button>
            }
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground">
            <MessagesSquare className="size-10 text-muted-foreground/60" />
            {!hasChannel ? (
              <p>Chưa nối trang Pancake nào. Quản trị vào <b className="text-foreground">Quản trị › Tích hợp</b> để thêm trang và webhook.</p>
            ) : selectedId ? (
              <p>Không tìm thấy hội thoại này.</p>
            ) : (
              <>
                <p className="max-w-sm">
                  Chọn một hội thoại để đọc tin, trả lời khách và <b className="text-foreground">tạo request</b> giao cho sales — hoặc gắn vào request có sẵn, bỏ qua tin rác.
                </p>
                <p className="text-xs">Phím tắt: <kbd className="rounded border px-1">J</kbd> / <kbd className="rounded border px-1">K</kbd> hội thoại sau / trước</p>
              </>
            )}
          </div>
        )}
      </section>

      {/* ---------- Cột 3: xử lý (màn rộng) / ngăn trượt (màn nhỏ) ---------- */}
      <aside aria-label="Xử lý hội thoại" className="hidden min-h-0 flex-col border-l bg-card xl:flex">
        {panel ?? (
          <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
            <span><Inbox className="mx-auto mb-2 size-8 text-muted-foreground/60" />Chưa chọn hội thoại</span>
          </div>
        )}
      </aside>
      {detail && (
        <Sheet open={panelOpen} onOpenChange={setPanelOpen}>
          <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md xl:hidden" onOpenAutoFocus={(e) => e.preventDefault()}>
            <SheetHeader className="sr-only">
              <SheetTitle>Xử lý hội thoại</SheetTitle>
              <SheetDescription>Tạo request, gắn vào request có sẵn hoặc bỏ qua</SheetDescription>
            </SheetHeader>
            {panelOpen && panel}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

/* ================= Panel xử lý ================= */

function LeadPanel({ d, sales, sources, selfOnly, tours }: { d: LeadDetail; sales: SalesOpt[]; sources: string[]; selfOnly: boolean; tours?: TourOption[] }) {
  const router = useRouter();
  const uid = useId();
  const id = (s: string) => `${uid}-${s}`;
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [phone, setPhone] = useState(d.phone);
  const [email, setEmail] = useState(d.email);
  const [name, setName] = useState(d.customerName);
  const [travelStart, setTravelStart] = useState("");
  const [days, setDays] = useState("");
  const [pax, setPax] = useState("");
  const [salesId, setSalesId] = useState(selfOnly ? (sales[0]?.id ?? "") : (d.suggestedSalesId ?? ""));
  const [pick, setPick] = useState<CustomerPick>({ kind: "none" });
  const [nat, setNat] = useState({ key: 0, value: "" });
  const [returning, setReturning] = useState<{ name: string; trips: number } | null>(null);
  /** Rời ô SĐT / email: tra khách cũ (khi chưa chọn khách) */
  const check = async (ph = phone, em = email) => setReturning(pick.kind === "none" && (ph.trim() || em.trim()) ? await lookupCustomer(ph, em) : null);
  const code = useTourCode({ name, sales: sales.find((x) => x.id === salesId), start: travelStart, days: Number(days) || 0, pax: paxOf(pax) });
  /** Chọn khách có sẵn → điền theo hồ sơ (ô hồ sơ trống thì giữ thông tin lấy từ chat) */
  const pickCustomer = (v: CustomerPick) => {
    setPick(v);
    setReturning(null);
    if (v.kind === "existing") {
      const c = v.customer;
      setName(c.name);
      if (c.phone) setPhone(c.phone);
      if (c.email) setEmail(c.email);
      setNat((n) => ({ key: n.key + 1, value: c.nationality }));
    } else if (v.kind === "new" && v.name) setName(v.name);
  };
  const [linkOpen, setLinkOpen] = useState(false);
  const [ref, setRef] = useState("");
  const open = d.status === "NEW" || d.status === "IGNORED";

  const goNext = () => router.push(d.afterHref, { scroll: false });

  const create = (fd: FormData) =>
    start(async () => {
      setError(undefined);
      const res = await createLeadFromChat(d.id, {}, fd);
      if (res.fieldErrors) return setErrors(res.fieldErrors);
      if (res.error) return setError(res.error);
      setErrors({});
      const salesName = sales.find((s) => s.id === fd.get("salesId"))?.name;
      toast.success(`Đã tạo request cho ${fd.get("customerName")}`, {
        description: salesName && !selfOnly ? `Đã giao ${salesName} — sales nhận được thông báo` : undefined,
        action: res.requestId ? { label: "Mở", onClick: () => router.push(`/requests/${res.requestId}`) } : undefined,
      });
      if (res.notice) toast.warning(res.notice);
      goNext();
    });
  const link = (value: string, label?: string) =>
    start(async () => {
      setError(undefined);
      const res = await linkChatToRequest(d.id, value);
      if (res.error) return setError(res.error);
      toast.success(`Đã gắn vào request ${label ?? value}`);
      goNext();
    });
  const ignore = () =>
    start(async () => {
      const res = await setChatIgnored(d.id, true);
      if (res.error) return setError(res.error);
      toast(`Đã bỏ qua hội thoại với ${d.customerName || "khách"}`, {
        action: {
          label: "Hoàn tác",
          onClick: async () => {
            await setChatIgnored(d.id, false);
            router.push(d.selfHref, { scroll: false });
          },
        },
      });
      goNext();
    });
  const restore = () =>
    start(async () => {
      const res = await setChatIgnored(d.id, false);
      if (res.error) return setError(res.error);
      toast.success("Đã khôi phục — hội thoại về mục Mới");
      router.refresh();
    });

  // Nguồn + Ads ID: khách đến từ quảng cáo thì hiện ngay (đã điền sẵn), không thì nằm trong "Thêm chi tiết"
  const sourceFields = (
    <>
      <Field label="Nguồn" htmlFor={id("source")}>
        <NativeSelect id={id("source")} name="source" defaultValue={d.defaultSource}>
          <option value="">—</option>
          {sources.map((x) => <option key={x}>{x}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Ads ID" htmlFor={id("ad")} error={errors.adId} info="Quảng cáo gần nhất khách bấm để nhắn (Pancake)">
        <Input id={id("ad")} name="adId" defaultValue={d.adId} className="font-mono" inputMode="numeric" />
        {d.adName && <p className="mt-1 text-xs text-muted-foreground">{d.adName}</p>}
      </Field>
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b py-3 pr-12 pl-4 xl:pr-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="truncate font-semibold">{d.customerName || "Khách chưa rõ tên"}</h2>
          <StatusBadge s={d.status} />
        </div>
        <p className="text-xs text-muted-foreground">
          {d.channelName} · {d.type === "COMMENT" ? "Comment" : "Inbox"}
          {d.assignees.length > 0 && <> · Pancake gán: <span className="text-foreground">{d.assignees.join(", ")}</span></>}
        </p>
        {d.tags.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1" aria-label="Tag trên Pancake">
            {d.tags.map((t) => <TagChip key={t.id} t={t} />)}
          </div>
        )}
      </div>

      {!open ? (
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
          {d.linked && (
            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">{d.status === "LEAD" ? "Đã tạo request" : "Đã gắn vào request"}</p>
              <Link href={d.linked.href} className="block font-mono font-medium hover:underline">{d.linked.code || "—"}</Link>
              <p>{d.linked.name}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted-foreground">Trạng thái</dt><dd>{d.linked.status}</dd>
                <dt className="text-muted-foreground">Sales</dt><dd>{d.linked.salesName ?? "Chưa chia"}</dd>
                {d.handledBy && (<><dt className="text-muted-foreground">Xử lý</dt><dd>{d.handledBy} · {d.handledAt}</dd></>)}
              </dl>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button asChild size="sm"><Link href={d.linked.href}>Mở request</Link></Button>
                <Button asChild size="sm" variant="outline"><Link href={d.linked.chatHref}>Chat trong chuyến đi</Link></Button>
                <InfoTip>Khách nhắn thêm trong hội thoại này thì tin tự vào mục Chat của chuyến đi.</InfoTip>
              </div>
            </div>
          )}
        </div>
      ) : (
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            create(new FormData(e.currentTarget));
          }}
        >
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {d.status === "IGNORED" && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2 text-xs">
                <span>Đã bỏ qua{d.handledBy && <> bởi {d.handledBy}</>} {d.handledAt}</span>
                <Button type="button" size="sm" variant="outline" onClick={restore} disabled={pending}><RotateCcw /> Khôi phục</Button>
              </div>
            )}
            {d.match && (
              <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm text-violet-900 dark:border-violet-900 dark:bg-violet-950/30 dark:text-violet-200">
                <p>
                  Trùng SĐT / email với {d.match.kind === "CUSTOMER" ? <b>khách hàng</b> : <b>lead</b>} <b>{d.match.name}</b>
                  {d.match.kind === "CUSTOMER" && <> (đã đặt {d.match.booked} chuyến)</>}.
                </p>
                <ul className="space-y-1">
                  {d.match.requests.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2 rounded-md bg-background/70 px-2 py-1 text-xs dark:bg-background/20">
                      <Link href={r.href} className="min-w-0 truncate hover:underline">
                        <span className="font-mono">{r.code || r.name}</span> · {r.status}
                      </Link>
                      <Button type="button" size="sm" variant="outline" className="h-7 shrink-0" disabled={pending} onClick={() => link(r.id, r.code || r.name)}>
                        <Link2 /> Gắn
                      </Button>
                    </li>
                  ))}
                </ul>
                <p className="text-xs">Cùng chuyến → bấm <b>Gắn</b>. Chuyến mới → tạo request bên dưới (sẽ vào hồ sơ của người này).</p>
              </div>
            )}
            {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

            <Field label="Khách hàng" htmlFor={id("customer")} className="min-w-0" info="Chọn khách có sẵn: request gắn vào hồ sơ đó, thông tin sửa bên dưới cập nhật hồ sơ. Không chọn: tự ghép theo SĐT / email, không thấy thì tạo khách mới.">
              <CustomerPicker id={id("customer")} value={pick} onChange={pickCustomer} newHint="tạo hồ sơ khách khi tạo request" />
            </Field>
            <Field label="Tên khách *" htmlFor={id("name")} error={errors.customerName}>
              <Input id={id("name")} name="customerName" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            {selfOnly ? (
              <input type="hidden" name="salesId" value={salesId} />
            ) : (
              <Field label="Sales phụ trách *" htmlFor={id("sales")} error={errors.salesId} info="Số trong ngoặc: request đang mở của sales đó. Chọn sẵn người được gán trên Pancake (nếu đã ghép ở Quản trị › Tích hợp)">
                <NativeSelect id={id("sales")} name="salesId" value={salesId} onChange={(e) => setSalesId(e.target.value)}>
                  <option value="">— Chọn sales —</option>
                  {sales.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.load})</option>)}
                </NativeSelect>
              </Field>
            )}
            <Field label="Phone / WhatsApp" htmlFor={id("phone")}>
              <Input id={id("phone")} name="phone" value={phone} onChange={(e) => setPhone(e.target.value)} onBlur={() => check()} />
              <Suggest values={d.phones} current={phone} onPick={(v) => { setPhone(v); check(v, email); }} />
            </Field>
            <Field label="Email" htmlFor={id("email")} error={errors.email}>
              <Input id={id("email")} name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => check()} />
              <Suggest values={d.emails} current={email} onPick={(v) => { setEmail(v); check(phone, v); }} />
            </Field>
            {/* SĐT / email như hội thoại thì khung "Trùng SĐT / email" ở trên đã báo */}
            {returning && pick.kind === "none" && !(d.match && phone.trim() === d.phone.trim() && email.trim() === d.email.trim()) && (
              <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900 dark:bg-violet-950/30 dark:text-violet-200">
                Khách cũ: <b>{returning.name}</b> — đã có {returning.trips} chuyến. Request mới sẽ được gắn vào hồ sơ khách này.
              </div>
            )}
            <Field label="Quốc tịch" htmlFor={id("nat")} error={errors.nationality}>
              <NationalitySelect key={nat.key} id={id("nat")} defaultValue={nat.value} />
            </Field>
            <Field label="Số khách" htmlFor={id("pax")} error={errors.pax}>
              <Input id={id("pax")} name="pax" value={pax} placeholder="2 hoặc 4-6" onChange={(e) => setPax(e.target.value)} />
            </Field>
            <TravelDatesFields className="gap-x-3 gap-y-3" idPrefix={`${uid}-`} start={travelStart} setStart={setTravelStart} days={days} setDays={setDays} errors={errors} />
            {tours ? (
              <TourPackageField tours={tours} idPrefix={`${uid}-`} days={Number(days) || d.tagDays} defaultRef={d.tagRef} error={errors.tourProductId} />
            ) : (
              <Field label="Ref package" htmlFor={id("ref")}>
                <Input id={id("ref")} name="refPackage" placeholder="5D4N" defaultValue={d.tagRef} />
              </Field>
            )}
            <TourCodeField code={code} id={id("code")} error={errors.code} className="" noSalesHint="Chọn sales phụ trách để có tag sales trong code" />
            <Field label="Notes của khách" htmlFor={id("cnotes")} info="Lấy từ tin nhắn của khách — sửa gọn lại nếu cần">
              <Textarea id={id("cnotes")} name="customerNotes" rows={4} defaultValue={d.customerNotes} />
            </Field>
            {d.adId && sourceFields}
            <details className="group rounded-lg border px-3 py-2">
              <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium">
                Thêm chi tiết <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-3 space-y-3">
                {!d.adId && sourceFields}
                <Field label="Ngày nhận" htmlFor={id("received")} error={errors.receivedAt}>
                  <Input id={id("received")} name="receivedAt" type="date" defaultValue={d.receivedAt} />
                </Field>
                <Field label="Ghi chú nội bộ" htmlFor={id("lnotes")}>
                  <Textarea id={id("lnotes")} name="note" rows={2} placeholder="Lưu thành ghi chú nội bộ đầu tiên của request" />
                </Field>
              </div>
            </details>
          </div>

          <div className="space-y-2 border-t bg-card p-3">
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? "Đang xử lý…" : selfOnly ? "Tạo request" : "Tạo request & giao sales"}
            </Button>
            {linkOpen ? (
              <div className="flex gap-2">
                <Input
                  aria-label="Code request hoặc link request"
                  placeholder="Code hoặc link request"
                  value={ref}
                  onChange={(e) => setRef(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (ref.trim()) link(ref);
                    }
                  }}
                  className="font-mono"
                  autoFocus
                />
                <Button type="button" variant="outline" disabled={pending || !ref.trim()} onClick={() => link(ref)}>Gắn</Button>
                <Button type="button" size="icon" variant="ghost" aria-label="Đóng" onClick={() => setLinkOpen(false)}><X /></Button>
              </div>
            ) : (
              <div className="flex gap-2">
                <Button type="button" variant="outline" className="flex-1" onClick={() => setLinkOpen(true)}>
                  <Link2 /> Gắn request
                </Button>
                {d.status === "NEW" && (
                  <Button type="button" variant="ghost" className="flex-1 text-muted-foreground" disabled={pending} onClick={ignore}>
                    <X /> Bỏ qua
                  </Button>
                )}
              </div>
            )}
            {d.pancakeUrl && (
              <a href={d.pancakeUrl} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                <ExternalLink className="size-3" /> Mở trên Pancake
              </a>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

/** Tag Pancake: viền + chấm theo màu tag trên Pancake */
function TagChip({ t }: { t: ChatTag }) {
  return (
    <span className="inline-flex h-4 max-w-40 items-center gap-1 rounded-full border bg-card px-1.5 text-[10px] font-medium text-foreground" style={t.color ? { borderColor: t.color } : undefined} title="Tag trên Pancake">
      <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" style={t.color ? { backgroundColor: t.color } : undefined} />
      <span className="truncate">{t.text}</span>
    </span>
  );
}

/** Gợi ý SĐT / email tìm thấy trong tin nhắn (bấm để điền) */
function Suggest({ values, current, onPick }: { values: string[]; current: string; onPick: (v: string) => void }) {
  const key = (s: string) => (s.includes("@") ? s.trim().toLowerCase() : s.replace(/\D/g, ""));
  const rest = values.filter((v) => key(v) !== key(current));
  if (rest.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      Trong tin nhắn:
      {rest.map((v) => (
        <button key={v} type="button" onClick={() => onPick(v)} className="rounded-full border px-2 py-0.5 font-mono text-foreground hover:bg-muted">
          {v}
        </button>
      ))}
    </div>
  );
}

function StatusBadge({ s }: { s: ChatLeadStatus }) {
  if (s === "LEAD") return <ToneBadge t="green">Đã tạo request</ToneBadge>;
  if (s === "LINKED") return <ToneBadge t="violet">Đã gắn request</ToneBadge>;
  if (s === "IGNORED") return <ToneBadge t="gray">Đã bỏ qua</ToneBadge>;
  return <ToneBadge t="blue">Mới</ToneBadge>;
}
