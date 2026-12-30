"use client";

import { paxOf } from "@/lib/domain/pax-range";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle, ArrowLeft, ChevronDown, ExternalLink, Inbox, Link2, ListChecks, MessageCircle, MessagesSquare, PartyPopper, Phone, Plus, RotateCcw, Search, Sparkles, SquarePen, UserRound, X,
} from "lucide-react";
import { askPancakeMapping, createLeadFromChat, linkChatToRequest, setChatIgnored, startNewTrip } from "@/app/actions/leads";
import { startAiQuote, type AiQuoteView } from "@/app/actions/ai-quote";
import { aiFillLead } from "@/app/actions/lead-ai";
import { AiQuoteCard, useAiQuote } from "@/components/ai-quote-card";
import { missingForQuote, notesWithAges, parseAges, unclearItems } from "@/lib/domain/ai-quote";
import { mergeLeadFill, onlyOne, refDaysOf } from "@/lib/domain/lead-fill";
import { durationCode } from "@/lib/domain/tour";
import { toastNotice } from "@/components/action-dialog";
import { ChatThread, type ChatTemplateOption } from "@/components/chat-thread";
import { CustomerField, useCustomerForm } from "@/components/customer-form";
import { Field, NativeSelect } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { SelectionBar, chipCls } from "@/components/lean";
import { NationalitySelect } from "@/components/nationality-select";
import { ToneBadge } from "@/components/status-badge";
import { TourCodeField, useTourCode } from "@/components/tour-code-field";
import { TravelDatesFields } from "@/components/travel-dates-fields";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useFocusError } from "@/components/use-focus-error";
import { useRun } from "@/components/use-run";
import type { CustomerMatch } from "@/lib/data/customers";
import { IGNORE_REASON_LABEL, type IgnoreReason } from "@/lib/inbox";
import type { ChatConversationView } from "@/lib/integrations/chat";
import type { ChatLeadStatus } from "@/lib/integrations/leads";
import type { ChatTag } from "@/lib/integrations/tags";
import { cn } from "@/lib/utils";
import { TourPackageField, type TourOption } from "../requests/tour-package-field";

type StatusFilter = "NEW" | "DONE" | "IGNORED" | "ALL";

export interface InboxItem {
  id: string;
  href: string;
  name: string;
  initials: string;
  tone: string;
  time: string;
  snippet: string;
  /** Khách nhắn cuối, chưa ai trả lời */
  awaiting: boolean;
  /** Khách cũ hỏi lại sau khi chuyến trước đã đóng */
  returning: boolean;
  ignoredReason?: string;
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
}

export interface LeadDetail {
  /** Có nút Điền bằng AI (cờ leadAi + khoá Claude API) */
  aiFill?: boolean;
  /** Có nút Tạo và báo giá bằng AI (thêm cờ báo giá) */
  aiQuote?: boolean;
  /** Lần báo giá bằng AI mới nhất của chuyến đang gắn */
  run?: AiQuoteView;
  /** Có nút AI soạn tin ở ô trả lời */
  aiReply?: boolean;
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
  /** Ngày khách mở đầu đợt trao đổi này */
  receivedAt: string;
  today: string;
  customerNotes: string;
  /** Khách trùng SĐT / email với hội thoại */
  match?: CustomerMatch;
  /** Hội thoại khác của cùng người trên trang này (vừa comment vừa inbox) */
  samePerson?: { free: string[]; linked?: { requestId: string; code: string; sales?: string; linkable: boolean } };
  /** Chuyến đang gắn; hội thoại Mới mà có chuyến = khách quay lại. Không có `href`: chuyến của sales khác, người xem không mở được */
  linked?: { href?: string; chatHref?: string; id: string; code: string; name: string; status: string; salesName?: string; lost: boolean };
  ignoredReason?: string;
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
  items, detail, selectedId, hasChannel, silent, isAdmin, notMapped, status, type, q, waiting, reasons, counts, filterHrefs, closeHref, sales, sources, selfOnly = false, pulse, tours,
}: {
  items: InboxItem[];
  detail?: LeadDetail;
  selectedId?: string;
  hasChannel: boolean;
  /** Trang Pancake không nhận được tin bất thường lâu */
  silent: { name: string; since?: string }[];
  isAdmin: boolean;
  /** Sales chưa được ghép với nhân viên Pancake → không thấy hội thoại được gán */
  notMapped: boolean;
  status: StatusFilter;
  type: string;
  /** Từ khoá đang tìm (tìm ở server, trong mọi trạng thái) */
  q: string;
  /** Đang lọc khách chờ trả lời quá 2 giờ */
  waiting: boolean;
  /** "Rác 12", "Hỏi vu vơ 5"… trong 30 ngày (tab Bỏ qua) */
  reasons: string[];
  counts: Record<StatusFilter, number>;
  pulse: { newToday: number; waiting: number };
  filterHrefs: { status: Record<StatusFilter, string>; type: Record<string, string>; wait: string; search: string; more?: string };
  closeHref: string;
  sales: SalesOpt[];
  sources: string[];
  /** Sales tự nhận lead của mình: request giao cho chính mình, không có ô chọn sales */
  selfOnly?: boolean;
  /** Tour mẫu (khi bật báo giá) → ô Ref package chọn tour */
  tours?: TourOption[];
}) {
  const router = useRouter();
  const [panelOpen, setPanelOpen] = useState(false);
  // Chọn nhiều hội thoại Mới để bỏ qua một lượt
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const canPick = useMemo(() => items.filter((i) => i.status === "NEW").map((i) => i.id), [items]);
  const chosen = canPick.filter((id) => picked.has(id));
  const stopPicking = () => { setPicking(false); setPicked(new Set()); };
  const [ignoring, startIgnore] = useRun();
  const ignoreMany = (reason: IgnoreReason) =>
    startIgnore(async () => {
      const ids = chosen;
      const r = await setChatIgnored(ids, true, reason);
      if (r.error) return void toast.error(r.error);
      toast(`Đã bỏ qua ${r.count} hội thoại`, { action: { label: "Hoàn tác", onClick: () => void setChatIgnored(ids, false).then(() => router.refresh()) } });
      stopPicking();
    });
  const allView = !q && !waiting;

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
  const ai = useAiQuote(detail?.linked?.href ? detail.linked.id : undefined, detail?.run);
  const panel = detail && <LeadPanel key={detail.id} d={detail} ai={ai} sales={sales} sources={sources} selfOnly={selfOnly} tours={tours} />;
  const actionLabel = detail?.status === "NEW" || detail?.status === "IGNORED" ? "Tạo request" : "Thông tin";

  return (
    <div className="grid h-[calc(100svh-6.5rem)] min-h-0 grid-cols-1 md:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_360px]">
      {/* ---------- Cột 1: danh sách hội thoại ---------- */}
      <aside aria-label="Danh sách hội thoại" className={cn("min-h-0 flex-col border-r bg-card", selected ? "hidden md:flex" : "flex")}>
        <div className="space-y-2 border-b p-3">
          <div className="flex gap-1">
            <SearchBox q={q} base={filterHrefs.search} />
            {canPick.length > 1 && (
              <Button type="button" size="icon" variant={picking ? "secondary" : "ghost"} aria-pressed={picking} aria-label="Chọn nhiều hội thoại" title="Chọn nhiều hội thoại" onClick={() => (picking ? stopPicking() : setPicking(true))}>
                <ListChecks />
              </Button>
            )}
          </div>
          <nav aria-label="Lọc theo trạng thái" className="grid grid-cols-4 gap-0.5 rounded-lg bg-muted p-0.5 text-xs">
            {(Object.keys(STATUS_LABEL) as StatusFilter[]).map((s) => {
              const on = allView && status === s;
              return (
                <Link
                  key={s}
                  href={filterHrefs.status[s]}
                  scroll={false}
                  aria-current={on ? "page" : undefined}
                  className={cn("rounded-md px-1 py-1 text-center whitespace-nowrap", on ? "bg-card font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {STATUS_LABEL[s]} <span className="tabular-nums">{counts[s]}</span>
                </Link>
              );
            })}
          </nav>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-xs text-muted-foreground">
            {(pulse.waiting > 0 || waiting) && (
              <Link href={filterHrefs.wait} scroll={false} aria-pressed={waiting} className={cn(chipCls(waiting, true), "h-7 text-xs")}>
                Chờ trả lời quá 2 giờ <b>{pulse.waiting}</b>{waiting && <X className="size-3" />}
              </Link>
            )}
            <span>Khách mới hôm nay <b className="text-foreground tabular-nums">{pulse.newToday}</b></span>
          </div>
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
          {status === "IGNORED" && allView && reasons.length > 0 && <p className="px-1 text-xs text-muted-foreground">30 ngày qua: {reasons.join(" · ")}</p>}
        </div>
        {silent.map((c) => (
          <div key={c.name} role="alert" className="flex items-start gap-2 border-b bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span>
              Không nhận được tin từ <b>{c.name}</b>{c.since && <> (lần cuối {c.since})</>}. Xem tin mới trên Pancake.{" "}
              {isAdmin ? <Link href="/admin/integrations" className="font-medium underline">Kiểm tra webhook</Link> : "Quản trị kiểm tra webhook ở Tích hợp."}
            </span>
          </div>
        ))}
        {picking && (
          <label className="flex cursor-pointer items-center gap-3 border-b px-3 py-2 text-xs font-medium">
            <input type="checkbox" className="size-4" checked={chosen.length > 0 && chosen.length === canPick.length} onChange={(e) => setPicked(new Set(e.target.checked ? canPick : []))} />
            Tất cả hội thoại Mới đang hiện ({canPick.length})
          </label>
        )}
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {items.map((i) => (
            <li key={i.id}>
              {picking ? (
                <label className={cn(ROW, i.status === "NEW" ? "cursor-pointer" : "opacity-50", picked.has(i.id) && "bg-primary/10")}>
                  <input
                    type="checkbox"
                    className="mt-3 size-4 shrink-0"
                    aria-label={`Chọn ${i.name}`}
                    disabled={i.status !== "NEW"}
                    checked={picked.has(i.id)}
                    onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(i.id); else n.delete(i.id); return n; })}
                  />
                  <RowBody i={i} />
                </label>
              ) : (
                <Link href={i.href} scroll={false} aria-current={i.id === selectedId ? "true" : undefined} className={cn(ROW, i.id === selectedId && "bg-primary/10 hover:bg-primary/10")}>
                  <RowBody i={i} />
                </Link>
              )}
            </li>
          ))}
          {items.length === 0 && (
            <li className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm text-muted-foreground">
              {q ? (
                <>Không thấy hội thoại khớp “{q}”.</>
              ) : notMapped ? (
                <NotMapped />
              ) : waiting ? (
                <>Không còn khách nào chờ quá 2 giờ.</>
              ) : status === "NEW" && hasChannel && !silent.length && (!selfOnly || counts.ALL > 0) ? (
                <>
                  <PartyPopper className="size-6 text-primary" />
                  Không còn tin mới cần xử lý.
                </>
              ) : selfOnly && counts.ALL === 0 ? (
                <>Chưa có hội thoại nào được gán cho bạn trên Pancake.</>
              ) : (
                <>Không có hội thoại nào.</>
              )}
            </li>
          )}
          {filterHrefs.more && (
            <li className="p-3 text-center">
              <Button asChild size="sm" variant="outline"><Link href={filterHrefs.more} scroll={false}>Xem thêm</Link></Button>
            </li>
          )}
          {notMapped && items.length > 0 && !q && <li className="flex flex-col items-center gap-2 px-6 py-4 text-center text-xs text-muted-foreground"><NotMapped /></li>}
        </ul>
        {picking && chosen.length > 0 && (
          <div className="border-t p-2">
            <SelectionBar count={chosen.length} onClear={() => setPicked(new Set())} className="static mt-0">
              <IgnoreMenu disabled={ignoring} onPick={ignoreMany} trigger={<Button type="button" size="sm" variant="secondary" disabled={ignoring}><X /> Bỏ qua</Button>} />
            </SelectionBar>
          </div>
        )}
      </aside>

      {/* ---------- Cột 2: chat ---------- */}
      <section aria-label="Tin nhắn" className={cn("min-h-0 min-w-0 flex-col bg-card", selected ? "flex" : "hidden md:flex")}>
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
            aiReply={detail.aiReply}
            quote={ai.run}
            onQuoteChange={ai.set}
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
          <SheetContent side="right" className="gap-0 p-0 xl:hidden" onOpenAutoFocus={(e) => e.preventDefault()}>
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

const ROW = "flex gap-3 border-b px-3 py-2.5 transition-colors hover:bg-muted/60";

/** Nội dung 1 dòng hội thoại */
function RowBody({ i }: { i: InboxItem }) {
  return (
    <>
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
          <span className={cn("truncate text-sm", i.awaiting ? "font-semibold" : "font-medium")}>{i.name}</span>
          <span className="shrink-0 text-[11px] text-muted-foreground">{i.time}</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span className={cn("line-clamp-1 flex-1 text-xs", i.awaiting ? "text-foreground" : "text-muted-foreground")}>{i.snippet}</span>
          {i.awaiting && <span className="size-2 shrink-0 rounded-full bg-primary" role="img" aria-label="Chờ trả lời" title="Chờ trả lời" />}
        </span>
        {(i.status !== "NEW" || i.returning || i.hasContact || i.assignee || i.fromAd || i.tags.length > 0) && (
          <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            {i.returning && <ToneBadge t="amber" className="h-4 px-1.5 text-[10px]">Khách quay lại</ToneBadge>}
            {i.status === "LEAD" && <ToneBadge t="green" className="h-4 px-1.5 text-[10px]">Request {i.requestCode}</ToneBadge>}
            {i.status === "LINKED" && <ToneBadge t="violet" className="h-4 px-1.5 text-[10px]">Gắn {i.requestCode}</ToneBadge>}
            {i.status === "IGNORED" && <ToneBadge t="gray" className="h-4 px-1.5 text-[10px]">{i.ignoredReason ?? "Đã bỏ qua"}</ToneBadge>}
            {i.fromAd && <ToneBadge t="blue" className="h-4 px-1.5 text-[10px]">Ads</ToneBadge>}
            {i.tags.map((t) => <TagChip key={t.id} t={t} />)}
            {i.hasContact && <span className="inline-flex items-center gap-0.5"><Phone className="size-3" /> có liên hệ</span>}
            {i.assignee && <span className="inline-flex min-w-0 items-center gap-0.5" title="Người được gán trên Pancake"><UserRound className="size-3 shrink-0" /> <span className="truncate">{i.assignee}</span></span>}
          </span>
        )}
      </span>
    </>
  );
}

/** Ô tìm: tìm ở server (mọi hội thoại, mọi trạng thái) sau khi ngừng gõ */
function SearchBox({ q, base }: { q: string; base: string }) {
  const router = useRouter();
  const [text, setText] = useState(q);
  const [pending, start] = useRun();
  const sent = useRef(q);
  // Địa chỉ đổi từ nơi khác (bấm tab, nút back) → ô tìm đi theo; kết quả của chính mình thì giữ chữ đang gõ
  useEffect(() => {
    if (q !== sent.current) { sent.current = q; setText(q); }
  }, [q]);
  useEffect(() => {
    const v = text.trim();
    if (v === sent.current) return;
    const t = setTimeout(() => {
      sent.current = v;
      const [path, qs] = base.split("?");
      const p = new URLSearchParams(qs);
      if (v) p.set("q", v);
      start(() => router.replace(p.size ? `${path}?${p}` : path, { scroll: false }));
    }, 350);
    return () => clearTimeout(t);
  }, [text, base, router]);
  return (
    <div className="relative min-w-0 flex-1">
      <Search className={cn("pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground", pending && "animate-pulse")} />
      <Input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Tìm tên, SĐT, nội dung…" aria-label="Tìm hội thoại" className="pl-8" />
    </div>
  );
}

/** Sales chưa được ghép với nhân viên Pancake: không phải hết việc, mà là không thấy việc */
function NotMapped() {
  const [sent, setSent] = useState(false);
  const [pending, start] = useRun();
  return (
    <>
      Tài khoản chưa ghép với nhân viên Pancake nên không thấy hội thoại được gán.
      <Button type="button" size="sm" variant="outline" disabled={pending || sent} onClick={() => start(async () => {
        const r = await askPancakeMapping();
        if (r.error) return void toast.error(r.error);
        setSent(true);
        toast.success("Đã báo Quản trị");
      })}>
        {sent ? "Đã báo Quản trị" : "Báo Quản trị"}
      </Button>
    </>
  );
}

/** Bỏ qua kèm lý do — 1 lần chạm */
function IgnoreMenu({ trigger, onPick, disabled }: { trigger: React.ReactNode; onPick: (r: IgnoreReason) => void; disabled?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {(Object.keys(IGNORE_REASON_LABEL) as IgnoreReason[]).map((r) => <DropdownMenuItem key={r} onSelect={() => onPick(r)}>{IGNORE_REASON_LABEL[r]}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ================= Panel xử lý ================= */

function LeadPanel({ d, sales, sources, selfOnly, tours, ai }: { d: LeadDetail; sales: SalesOpt[]; sources: string[]; selfOnly: boolean; tours?: TourOption[]; ai: ReturnType<typeof useAiQuote> }) {
  const router = useRouter();
  const uid = useId();
  const id = (s: string) => `${uid}-${s}`;
  const [pending, start] = useRun();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  useFocusError(formRef, errors);
  const [error, setError] = useState<string>();
  const cus = useCustomerForm({ name: d.customerName, phone: d.phone, email: d.email, match: d.match });
  const { name, setName, phone, setPhone, email, setEmail, nat, setNationality, check } = cus;
  const [travelStart, setTravelStart] = useState("");
  const [days, setDays] = useState("");
  const [pax, setPax] = useState("");
  const [ages, setAges] = useState("");
  /** Ô AI vừa điền: tô nền để sales biết chỗ cần đọc lại */
  const [byAi, setByAi] = useState<Set<string>>(new Set());
  const tint = (k: string) => (byAi.has(k) ? "border-amber-300 bg-amber-50/60 dark:bg-amber-500/10" : undefined);
  const [notes, setNotes] = useState(d.customerNotes);
  /** Ô Khoảng thời gian không điều khiển: đổi key để điền chữ mới */
  const [dateText, setDateText] = useState({ key: 0, value: "" });
  /** Ô tour mẫu không điều khiển: đổi key để chọn tour AI gợi ý (giữ chữ Ref package đang có) */
  const [tourPick, setTourPick] = useState({ key: 0, id: "", ref: d.tagRef ?? "" });
  const [aiPending, setAiPending] = useState(false);
  const [source, setSource] = useState(d.defaultSource);
  const [note, setNote] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [salesId, setSalesId] = useState(selfOnly ? (sales[0]?.id ?? "") : (d.suggestedSalesId ?? ""));
  const [withPerson, setWithPerson] = useState(true);
  const code = useTourCode({ name, sales: sales.find((x) => x.id === salesId), start: travelStart, days: Number(days) || 0, pax: paxOf(pax) });
  const [linkOpen, setLinkOpen] = useState(false);
  const [ref, setRef] = useState("");
  const open = d.status === "NEW" || d.status === "IGNORED";

  const goNext = () => router.push(d.afterHref, { scroll: false });
  const unclear = unclearItems(note);

  const create = (fd: FormData, quote = false) =>
    start(async () => {
      setError(undefined);
      const kids = parseAges(ages);
      if (!kids) return setErrors({ childAges: 'Ghi tuổi từng bé, vd. "8, 5"' });
      // Request chỉ có tổng số khách: tuổi trẻ em ghi vào Notes để người soạn sau vẫn thấy
      fd.set("customerNotes", notesWithAges(String(fd.get("customerNotes") ?? ""), kids));
      if (quote) {
        const missing = missingForQuote({
          travelStart: String(fd.get("travelStart") ?? ""), pax: paxOf(pax) || undefined, days: Number(days) || undefined,
          tourProductId: String(fd.get("tourProductId") ?? ""), customerNotes: String(fd.get("customerNotes") ?? ""), refPackage: String(fd.get("refPackage") ?? ""),
        });
        if (missing.length) return setError(`Chưa báo giá được, thiếu ${missing.join(", ")}`);
      }
      const res = await createLeadFromChat(d.id, {}, fd);
      if (res.fieldErrors) return setErrors(res.fieldErrors);
      setErrors({});
      if (res.error) return setError(res.error);
      const salesName = sales.find((s) => s.id === fd.get("salesId"))?.name;
      toast.success(`Đã tạo request cho ${fd.get("customerName")}`, {
        description: salesName && !selfOnly ? `Đã giao ${salesName} — sales nhận được thông báo` : undefined,
        action: res.requestId ? { label: "Mở", onClick: () => router.push(`/requests/${res.requestId}`) } : undefined,
      });
      toastNotice(res);
      if (quote && res.requestId) {
        const q = await startAiQuote(res.requestId, { conversationId: d.id, childAges: kids });
        if (q.error) toast.error(q.error);
        // Ở lại hội thoại này: panel chuyển sang tiến độ
        return router.refresh();
      }
      goNext();
    });
  const link = (value: string, label?: string) =>
    start(async () => {
      setError(undefined);
      const res = await linkChatToRequest(d.id, value);
      if (res.error) return setError(res.error);
      toast.success(`Đã gắn vào request ${label ?? value}`, { description: res.reopened ? "Request đang Không chốt → mở lại, follow-up hôm nay" : undefined });
      goNext();
    });
  const ignore = (reason?: IgnoreReason) =>
    start(async () => {
      const res = await setChatIgnored(d.id, true, reason);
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
  const newTrip = () =>
    start(async () => {
      const res = await startNewTrip(d.id);
      if (res.error) return setError(res.error);
      router.refresh();
    });

  /**
   * Dùng AI: điền càng nhiều ô càng tốt — chỉ ô còn trống (tên Facebook / nguồn / notes điền sẵn chưa sửa thì được thay);
   * SĐT / email lấy thẳng từ chat (không qua AI) khi chỉ có đúng một; người dùng xem lại rồi mới Tạo request; Hoàn tác trả về như trước
   */
  const aiFill = async () => {
    setError(undefined);
    setAiPending(true);
    try {
      const res = await aiFillLead(d.id);
      if (res.error || !res.fill) return setError(res.error ?? "AI không đọc được, thử lại");
      const f = formRef.current ? new FormData(formRef.current) : undefined;
      const now = {
        customerName: name, nationality: String(f?.get("nationality") ?? ""), pax, childAges: d.aiQuote ? ages : undefined, travelStart, days, customerNotes: notes,
        travelDateText: String(f?.get("travelDateText") ?? ""), defaultNotes: d.customerNotes,
        tourProductId: tours ? String(f?.get("tourProductId") ?? "") : undefined,
        defaultName: d.customerName, phone, email, source, defaultSource: d.defaultSource, fromAd: !!d.adId, note,
      };
      const refNow = String(f?.get("refPackage") ?? "");
      const { patch, filled } = mergeLeadFill(now, { ...res.fill, phone: res.fill.phone ?? onlyOne(d.phones), email: res.fill.email ?? onlyOne(d.emails) });
      const pickedTour = patch.tourProductId ? tours?.find((t) => t.id === patch.tourProductId) : undefined;
      // Khách không nói số ngày → theo Ref package: tour AI vừa chọn / tour đang chọn, không có tour thì chữ Ref package (tag "7D6N")
      if (patch.days === undefined && !days.trim()) {
        const tourNow = pickedTour ?? (now.tourProductId ? tours?.find((t) => t.id === now.tourProductId) : undefined);
        const rd = refDaysOf(tourNow, refNow || d.tagRef);
        if (rd) {
          patch.days = String(rd);
          filled.push("số ngày (theo Ref package)");
        }
      }
      if (!filled.length) return void toast("AI không tìm thêm được thông tin cho các ô còn trống");
      const apply = (p: typeof patch, tour: { id: string; ref: string } | undefined) => {
        if (p.customerName !== undefined) setName(p.customerName);
        if (p.nationality !== undefined) setNationality(p.nationality);
        if (p.pax !== undefined) setPax(p.pax);
        if (p.childAges !== undefined) setAges(p.childAges);
        if (p.travelStart !== undefined) setTravelStart(p.travelStart);
        if (p.days !== undefined) setDays(p.days);
        if (p.customerNotes !== undefined) setNotes(p.customerNotes);
        if (p.travelDateText !== undefined) setDateText((t) => ({ key: t.key + 1, value: p.travelDateText! }));
        if (p.phone !== undefined) setPhone(p.phone);
        if (p.email !== undefined) setEmail(p.email);
        if (p.source !== undefined) setSource(p.source);
        if (p.note !== undefined) setNote(p.note);
        if (tour) setTourPick((t) => ({ key: t.key + 1, ...tour }));
        if (p.phone !== undefined || p.email !== undefined) void check(p.phone ?? phone, p.email ?? email);
      };
      setByAi(new Set(Object.keys(patch)));
      apply(patch, pickedTour && { id: pickedTour.id, ref: refNow.trim() || durationCode(pickedTour.durationDays) });
      // Ô nằm trong "Thêm chi tiết" vừa được điền → mở ra cho thấy
      if ((patch.note !== undefined && !unclearItems(patch.note).length) || (patch.source !== undefined && !d.adId)) setMoreOpen(true);
      const undo = Object.fromEntries(Object.keys(patch).map((k) => [k, now[k as keyof typeof now]])) as typeof patch;
      toast.success(`AI đã điền ${filled.join(", ")}`, {
        description: pickedTour ? `Tour mẫu: ${pickedTour.name}${res.fill.tourReason ? ` (${res.fill.tourReason})` : ""}. Kiểm tra lại trước khi tạo request` : "Kiểm tra lại trước khi tạo request",
        duration: 15_000,
        // Góc dưới phải là các nút Tạo request
        position: "top-center",
        action: { label: "Hoàn tác", onClick: () => { setByAi(new Set()); apply(undo, pickedTour && { id: now.tourProductId ?? "", ref: refNow }); } },
      });
    } catch {
      setError("Không đọc được, thử lại");
    } finally {
      setAiPending(false);
    }
  };

  // Nguồn + Ads ID: khách đến từ quảng cáo thì hiện ngay (đã điền sẵn), không thì nằm trong "Thêm chi tiết"
  const sourceFields = (
    <>
      <Field label="Nguồn" htmlFor={id("source")}>
        <NativeSelect id={id("source")} name="source" value={source} onChange={(e) => setSource(e.target.value)}>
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

  const received = (
    <Field label="Ngày nhận" htmlFor={id("received")} error={errors.receivedAt} info="Ngày khách mở đầu đợt trao đổi này">
      <Input id={id("received")} name="receivedAt" type="date" defaultValue={d.receivedAt} />
    </Field>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b py-3 pr-12 pl-4 xl:pr-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="truncate font-semibold">{d.customerName || "Khách chưa rõ tên"}</h2>
          <StatusBadge s={d.status} returning={!!d.linked} />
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
              {d.linked.href ? <Link href={d.linked.href} className="block font-mono font-medium hover:underline">{d.linked.code || "—"}</Link> : <p className="font-mono font-medium">{d.linked.code || "—"}</p>}
              <p>{d.linked.name}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted-foreground">Trạng thái</dt><dd>{d.linked.status}</dd>
                <dt className="text-muted-foreground">Sales</dt><dd>{d.linked.salesName ?? "Chưa chia"}</dd>
                {d.handledBy && (<><dt className="text-muted-foreground">Xử lý</dt><dd>{d.handledBy} · {d.handledAt}</dd></>)}
              </dl>
              <div className="flex flex-wrap gap-2 pt-1">
                {d.linked.href && <Button asChild size="sm"><Link href={d.linked.href}>Mở chuyến</Link></Button>}
                {d.linked.chatHref && <Button asChild size="sm" variant="outline"><Link href={d.linked.chatHref}>Chat trong chuyến đi</Link></Button>}
                <InfoTip>Khách nhắn thêm trong hội thoại này thì tin tự vào mục Chat của chuyến đi, sales phụ trách nhận thông báo.</InfoTip>
              </div>
            </div>
          )}
          {ai.run && <AiQuoteCard run={ai.run} requestId={d.linked!.id} onChange={ai.set} />}
          {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          <div className="flex items-center">
            <Button type="button" size="sm" variant="outline" onClick={newTrip} disabled={pending}><Plus /> Chuyến mới</Button>
            <InfoTip>Khách hỏi thêm một chuyến khác: hội thoại về mục Mới để tạo request mới, chuyến hiện tại giữ đoạn chat tới lúc này.</InfoTip>
          </div>
        </div>
      ) : (
        <form
          ref={formRef}
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            create(new FormData(e.currentTarget));
          }}
        >
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {d.status === "IGNORED" && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2 text-xs">
                <span>Đã bỏ qua{d.ignoredReason && ` · ${d.ignoredReason}`}{d.handledBy && <> bởi {d.handledBy}</>} {d.handledAt}</span>
                <Button type="button" size="sm" variant="outline" onClick={restore} disabled={pending}><RotateCcw /> Khôi phục</Button>
              </div>
            )}
            {d.status === "NEW" && d.linked && (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-500/10 dark:text-amber-100">
                <p>
                  Khách quay lại. Chuyến trước: {d.linked.href ? <Link href={d.linked.href} className="font-mono font-medium hover:underline">{d.linked.code || d.linked.name}</Link> : <span className="font-mono font-medium">{d.linked.code || d.linked.name}</span>} · {d.linked.status}
                  {d.linked.salesName && <> · {d.linked.salesName}</>}
                </p>
                {d.linked.lost && d.linked.href && (
                  <Button type="button" size="sm" variant="outline" className="h-7 bg-card" disabled={pending} onClick={() => link(d.linked!.id, d.linked!.code || d.linked!.name)}>
                    <RotateCcw /> Mở lại request cũ
                  </Button>
                )}
              </div>
            )}
            {d.samePerson?.linked && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm text-violet-900 dark:border-violet-900 dark:bg-violet-950/30 dark:text-violet-200">
                <span>Cùng người với chat đã gắn request <b className="font-mono">{d.samePerson.linked.code}</b>{d.samePerson.linked.sales && ` · ${d.samePerson.linked.sales}`}</span>
                {d.samePerson.linked.linkable && (
                  <Button type="button" size="sm" variant="outline" className="h-7 bg-card" disabled={pending} onClick={() => link(d.samePerson!.linked!.requestId, d.samePerson!.linked!.code)}><Link2 /> Gắn</Button>
                )}
              </div>
            )}
            {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

            {d.aiFill && (
              <div className="flex items-center gap-1">
                <Button type="button" size="sm" variant="outline" onClick={aiFill} disabled={pending || aiPending}>
                  <Sparkles /> {aiPending ? "AI đang đọc chat…" : "AI tạo request"}
                </Button>
                <InfoTip>AI đọc đoạn chat của đợt này (đã che email, số điện thoại) rồi điền các ô còn trống: tên (thay tên Facebook nếu khách tự xưng tên khác), quốc tịch, số khách, ngày đi, số ngày, notes của khách (đủ ý, theo nhóm), tour mẫu (chỉ khi khớp rõ), nguồn (khi khách nói biết công ty từ đâu), ghi chú nội bộ (thông tin còn thiếu để báo giá). SĐT / email lấy thẳng từ chat khi chỉ có đúng một. Xem lại trước khi tạo request.</InfoTip>
              </div>
            )}
            {unclear.length > 0 && (
              <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-500/10 dark:text-amber-100">
                <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="size-4" /> Khách chưa nói rõ ({unclear.length})</p>
                <ul className="list-disc pl-5">{unclear.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            )}
            <CustomerField id={id("customer")} form={cus} what="request" error={errors.customerId} onLink={(t) => link(t.requestId, t.label)} linking={pending} />
            {!!d.samePerson?.free.length && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 size-4" checked={withPerson} onChange={(e) => setWithPerson(e.target.checked)} />
                <span>Gắn luôn {d.samePerson.free.length} hội thoại khác của người này ({[...new Set(d.samePerson.free)].map((t) => TYPE_LABEL[t]?.toLowerCase() ?? t).join(", ")})</span>
              </label>
            )}
            <input type="hidden" name="samePerson" value={withPerson ? "1" : "0"} />
            <Field label="Tên khách *" htmlFor={id("name")} error={errors.customerName}>
              <Input id={id("name")} name="customerName" className={tint("customerName")} value={name} onChange={(e) => setName(e.target.value)} />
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
            <Field label="Quốc tịch" htmlFor={id("nat")} error={errors.nationality}>
              <NationalitySelect key={nat.key} id={id("nat")} defaultValue={nat.value} />
            </Field>
            <div className={cn(d.aiQuote && "grid grid-cols-2 gap-3")}>
              <Field label="Số khách" htmlFor={id("pax")} error={errors.pax} info={d.aiQuote ? "Gồm cả trẻ em" : undefined}>
                <Input id={id("pax")} name="pax" className={tint("pax")} value={pax} placeholder="2 hoặc 4-6" onChange={(e) => setPax(e.target.value)} />
              </Field>
              {d.aiQuote && (
                <Field label="Tuổi trẻ em" htmlFor={id("ages")} error={errors.childAges} info="Tuổi từng bé trong số khách, cách nhau dấu phẩy. Dùng để tính giá trẻ em khi báo giá bằng AI">
                  <Input id={id("ages")} name="childAges" className={tint("childAges")} value={ages} placeholder="8, 5" onChange={(e) => setAges(e.target.value)} />
                </Field>
              )}
            </div>
            <TravelDatesFields key={`dates-${dateText.key}`} defaultText={dateText.value} className="gap-x-3 gap-y-3" idPrefix={`${uid}-`} start={travelStart} setStart={setTravelStart} days={days} setDays={setDays} errors={errors} />
            {tours ? (
              <TourPackageField key={`tour-${tourPick.key}`} tours={tours} idPrefix={`${uid}-`} days={Number(days) || d.tagDays} defaultTourId={tourPick.id || undefined} defaultRef={tourPick.ref} error={errors.tourProductId} />
            ) : (
              <Field label="Ref package" htmlFor={id("ref")}>
                <Input id={id("ref")} name="refPackage" placeholder="5D4N" defaultValue={d.tagRef} />
              </Field>
            )}
            <TourCodeField code={code} id={id("code")} error={errors.code} className="" noSalesHint="Chọn sales phụ trách để có tag sales trong code" />
            <Field label="Notes của khách" htmlFor={id("cnotes")} info="Lấy từ tin nhắn của khách — sửa gọn lại nếu cần">
              <Textarea id={id("cnotes")} name="customerNotes" className={tint("customerNotes")} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            {d.adId && sourceFields}
            {d.receivedAt !== d.today && received}
            <details className="group rounded-lg border px-3 py-2" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
              <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium">
                Thêm chi tiết <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-3 space-y-3">
                {!d.adId && sourceFields}
                {d.receivedAt === d.today && received}
                <Field label="Ghi chú nội bộ" htmlFor={id("lnotes")}>
                  <Textarea id={id("lnotes")} name="note" rows={note ? 4 : 2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lưu thành ghi chú nội bộ đầu tiên của request" />
                </Field>
              </div>
            </details>
          </div>

          <div className="space-y-2 border-t bg-card p-3">
            {Object.keys(errors).length > 0 && <p role="alert" className="text-xs text-destructive">{Object.values(errors).join(" · ")}</p>}
            {d.aiQuote && (
              <div className="flex items-center gap-1">
                <Button type="button" className="flex-1" disabled={pending || aiPending} onClick={() => formRef.current && create(new FormData(formRef.current), true)}>
                  <Sparkles /> {pending ? "Đang xử lý…" : "Tạo và báo giá bằng AI"}
                </Button>
                <InfoTip>Tạo request, rồi AI lên chương trình từ tour mẫu, tính giá và soạn tin (1–3 phút, mở khách khác vẫn chạy). Kết quả là báo giá nháp và tin nháp: không gửi gì cho khách. Cần ngày đến, số khách, số ngày hoặc tour mẫu.</InfoTip>
              </div>
            )}
            <Button type="submit" variant={d.aiQuote ? "outline" : "default"} className="w-full" disabled={pending}>
              {pending && !d.aiQuote ? "Đang xử lý…" : selfOnly ? "Tạo request" : "Tạo request & giao sales"}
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
                {d.status === "NEW" && (d.linked ? (
                  <Button type="button" variant="ghost" className="flex-1 text-muted-foreground" disabled={pending} title="Không phải chuyến mới: chat trở về chuyến trước" onClick={() => ignore()}><X /> Bỏ qua</Button>
                ) : (
                  <IgnoreMenu disabled={pending} onPick={ignore} trigger={<Button type="button" variant="ghost" className="flex-1 text-muted-foreground"><X /> Bỏ qua <ChevronDown className="size-3.5" /></Button>} />
                ))}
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

function StatusBadge({ s, returning }: { s: ChatLeadStatus; returning: boolean }) {
  if (s === "LEAD") return <ToneBadge t="green">Đã tạo request</ToneBadge>;
  if (s === "LINKED") return <ToneBadge t="violet">Đã gắn request</ToneBadge>;
  if (s === "IGNORED") return <ToneBadge t="gray">Đã bỏ qua</ToneBadge>;
  return returning ? <ToneBadge t="amber">Khách quay lại</ToneBadge> : <ToneBadge t="blue">Mới</ToneBadge>;
}
