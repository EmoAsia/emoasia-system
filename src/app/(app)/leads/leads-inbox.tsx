"use client";

import { paxOf } from "@/lib/domain/pax-range";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle, ArrowLeft, Check, ChevronDown, ChevronUp, Inbox, Link2, ListChecks, ListFilter, MessageCircle, MessagesSquare, PartyPopper, Phone, Plus, Reply, RotateCcw, Search, Sparkles, SquarePen, X,
} from "lucide-react";
import { askPancakeMapping, createLeadFromChat, linkChatToRequest, setChatIgnored, startNewTrip, undoCreateLead } from "@/app/actions/leads";
import { chatTagCounts } from "@/app/actions/chat";
import { startAiQuote, type AiQuoteView } from "@/app/actions/ai-quote";
import { aiFillLead } from "@/app/actions/lead-ai";
import { AiQuoteCard, useAiQuote } from "@/components/ai-quote-card";
import { missingForQuote, unclearItems } from "@/lib/domain/ai-quote";
import { mergeLeadFill, onlyOne, refDaysOf } from "@/lib/domain/lead-fill";
import { durationCode } from "@/lib/domain/tour";
import { toastNotice } from "@/components/action-dialog";
import { TagLabel } from "@/components/chat-tags";
import { AI_TONE, ChatThread, type ChatTemplateOption } from "@/components/chat-thread";
import { CustomerField, useCustomerForm } from "@/components/customer-form";
import { CustomerPicker } from "@/components/customer-picker";
import { Field, NativeSelect } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { SelectionBar, chipCls } from "@/components/lean";
import { NationalitySelect } from "@/components/nationality-select";
import { TourCodeField, useTourCode } from "@/components/tour-code-field";
import { TravelDatesFields } from "@/components/travel-dates-fields";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useFocusError } from "@/components/use-focus-error";
import { useRun } from "@/components/use-run";
import type { CustomerMatch } from "@/lib/data/customers";
import { TAG_GROUPS, TAG_GROUP_LABEL, shortTag, tagTone, type ChatTag } from "@/lib/domain/chat-tags";
import { IGNORE_REASON_LABEL, PICK_IGNORE_REASONS, type IgnoreReason } from "@/lib/inbox";
import type { ChatConversationView } from "@/lib/integrations/chat";
import type { ChatLeadStatus } from "@/lib/integrations/leads";
import { cn } from "@/lib/utils";
import { TourPackageField, type TourOption } from "../requests/tour-package-field";

type StatusFilter = "ALL" | "WAIT" | "DONE" | "IGNORED";

export interface InboxItem {
  id: string;
  href: string;
  name: string;
  initials: string;
  tone: string;
  /** Thời gian tin cuối; sắp hết hạn 24 giờ thì còn bao lâu */
  time: string;
  /** Sắp hết hạn 24 giờ của Facebook */
  urgent: boolean;
  snippet: string;
  /** Bên mình nhắn cuối */
  ours: boolean;
  /** Khách nhắn cuối, chưa ai trả lời */
  awaiting: boolean;
  type: string;
  status: ChatLeadStatus;
  /** Dòng phụ: khách quay lại, request, quảng cáo */
  meta: string;
  tags: ChatTag[];
  /** Đã bỏ qua: hiện mờ */
  muted: boolean;
  hasContact: boolean;
  /** Người được gán trên Pancake */
  assignee?: string;
  unassigned: boolean;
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
  /** Dòng dưới tên khách ở khung chat */
  subtitle: string;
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

const STATUS_LABEL: Record<StatusFilter, string> = { ALL: "Tất cả", WAIT: "Chờ trả lời", DONE: "Có request", IGNORED: "Bỏ qua" };
const TYPE_LABEL: Record<string, string> = { INBOX: "inbox", COMMENT: "comment" };
const FLAG_LABEL = { inbox: "Inbox", comment: "Comment", ad: "Từ quảng cáo", none: "Chưa gán sales", contact: "Có SĐT / email", wait: "Chờ quá 2 giờ", urgent: "Sắp hết hạn 24 giờ", untagged: "Chưa gắn tag" } as const;
type Flag = keyof typeof FLAG_LABEL;
/** Câu hỏi chèn vào ô trả lời khi khách chưa nói */
const ASK = [
  { key: "nat", label: "Quốc tịch", text: "Which country are you travelling from?" },
  { key: "pax", label: "Số khách", text: "How many people are in your group (adults and children)?" },
  { key: "when", label: "Ngày đến", text: "When would you like to travel?" },
  { key: "days", label: "Số ngày", text: "How many days do you have in Vietnam?" },
  { key: "phone", label: "WhatsApp", text: "May I have your WhatsApp number so we can send the plan there?" },
] as const;

export function LeadsInbox({
  items, detail, selectedId, hasChannel, silent, isAdmin, notMapped, status, flags, tags, tagOptions, q, reasons, counts, filterHrefs, closeHref, sales, sources, selfOnly = false, tours,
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
  /** Ô đang tick ở nút Lọc */
  flags: Flag[];
  /** Tag đang lọc (theo tên) + mọi tag lọc được */
  tags: string[];
  tagOptions: ChatTag[];
  /** Từ khoá đang tìm (tìm ở server, trong mọi trạng thái) */
  q: string;
  /** "Rác 12", "Hỏi vu vơ 5"… trong 30 ngày (tab Bỏ qua) */
  reasons: string[];
  counts: Record<StatusFilter, number>;
  /** `noFlags`: địa chỉ hiện tại, bỏ hết bộ lọc */
  filterHrefs: { status: Record<StatusFilter, string>; noFlags: string; search: string; more?: string };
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
  const [ask, setAsk] = useState<{ key: number; text: string }>();
  // Chọn nhiều hội thoại chưa xử lý để bỏ qua một lượt
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const canPick = items.filter((i) => i.status === "NEW").map((i) => i.id);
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

  // Phím tắt: J / K chuyển hội thoại (khi không gõ chữ)
  const firstHref = items[0]?.href;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]")) return;
      const k = e.key.toLowerCase();
      const to = k === "j" ? (detail ? detail.nextHref : firstHref) : k === "k" ? detail?.prevHref : undefined;
      if (to) {
        e.preventDefault();
        router.push(to, { scroll: false });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, firstHref, router]);

  const selected = !!selectedId;
  const ai = useAiQuote(detail?.linked?.href ? detail.linked.id : undefined, detail?.run);
  const panel = detail && (
    <LeadPanel
      key={detail.id} d={detail} ai={ai} sales={sales} sources={sources} selfOnly={selfOnly} tours={tours}
      onAsk={(text) => { setAsk((a) => ({ key: (a?.key ?? 0) + 1, text })); setPanelOpen(false); }}
    />
  );
  const actionLabel = detail?.status === "NEW" || detail?.status === "IGNORED" ? "Tạo request" : "Thông tin";

  return (
    <div className="grid h-[calc(100svh-3rem)] min-h-0 grid-cols-1 md:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[332px_minmax(0,1fr)_360px]">
      {/* ---------- Cột 1: danh sách hội thoại ---------- */}
      <aside aria-label="Danh sách hội thoại" className={cn("min-h-0 flex-col border-r bg-card", selected ? "hidden md:flex" : "flex")}>
        <div className="space-y-2 px-3 pt-2.5">
          <div className="flex items-center gap-1">
            <h1 className="min-w-0 flex-1 truncate pl-1 text-base font-semibold">Pancake Leads</h1>
            {(canPick.length > 1 || picking) && (
              <Button type="button" size="icon" variant={picking ? "secondary" : "ghost"} aria-pressed={picking} aria-label="Chọn nhiều hội thoại" title="Chọn nhiều hội thoại" onClick={() => (picking ? stopPicking() : setPicking(true))}>
                <ListChecks />
              </Button>
            )}
            <FilterMenu flags={flags} tags={tags} options={tagOptions} base={filterHrefs.noFlags} />
          </div>
          <SearchBox q={q} base={filterHrefs.search} />
          <ActiveFilters flags={flags} tags={tags} options={tagOptions} base={filterHrefs.noFlags} />
          <nav aria-label="Lọc theo trạng thái" className="-mx-3 grid grid-cols-4 border-b px-1">
            {(Object.keys(STATUS_LABEL) as StatusFilter[]).map((s) => {
              const on = !q && status === s;
              return (
                <Link
                  key={s}
                  href={filterHrefs.status[s]}
                  scroll={false}
                  aria-current={on ? "page" : undefined}
                  className={cn("flex flex-col items-center border-b-2 pt-0.5 pb-1.5", on ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
                >
                  <span className="text-base leading-6 font-semibold tabular-nums">{counts[s].toLocaleString("vi-VN")}</span>
                  <span className="text-xs font-medium whitespace-nowrap">{STATUS_LABEL[s]}</span>
                </Link>
              );
            })}
          </nav>
        </div>
        {status === "IGNORED" && !q && reasons.length > 0 && <p className="border-b px-4 py-1.5 text-xs text-muted-foreground">30 ngày qua: {reasons.join(" · ")}</p>}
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
          <label className="flex cursor-pointer items-center gap-3 border-b px-3.5 py-2 text-xs font-medium">
            <input type="checkbox" className="size-4" checked={chosen.length > 0 && chosen.length === canPick.length} onChange={(e) => setPicked(new Set(e.target.checked ? canPick : []))} />
            Tất cả đang hiện ({canPick.length})
          </label>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul>
            {items.map((i) => (
              <li key={i.id}>
                {picking ? (
                  <label className={cn(ROW, i.status === "NEW" ? "cursor-pointer" : "opacity-50", picked.has(i.id) && "bg-primary/10")}>
                    <input
                      type="checkbox"
                      className="peer sr-only"
                      aria-label={`Chọn ${i.name}`}
                      disabled={i.status !== "NEW"}
                      checked={picked.has(i.id)}
                      onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(i.id); else n.delete(i.id); return n; })}
                    />
                    <RowBody i={i} tick={i.status === "NEW" ? picked.has(i.id) : undefined} />
                  </label>
                ) : (
                  <Link
                    href={i.href} scroll={false} aria-current={i.id === selectedId ? "true" : undefined}
                    className={cn(ROW, i.awaiting && "bg-background", i.muted && "opacity-60", i.id === selectedId && "bg-primary/10 opacity-100 hover:bg-primary/10")}
                  >
                    <RowBody i={i} />
                  </Link>
                )}
              </li>
            ))}
            {filterHrefs.more && <li className="p-2 text-center"><Button asChild size="sm" variant="ghost"><Link href={filterHrefs.more} scroll={false}>Xem thêm</Link></Button></li>}
          </ul>
          {items.length === 0 && (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm text-muted-foreground">
              {q ? (
                <>Không thấy hội thoại khớp “{q}”.</>
              ) : notMapped ? (
                <NotMapped />
              ) : status === "WAIT" && !flags.length && !tags.length && hasChannel && !silent.length && (!selfOnly || Object.values(counts).some(Boolean)) ? (
                <>
                  <PartyPopper className="size-6 text-primary" />
                  Không còn khách chờ trả lời.
                </>
              ) : selfOnly && !Object.values(counts).some(Boolean) ? (
                <>Chưa có hội thoại nào được gán cho bạn trên Pancake.</>
              ) : (
                <>Không có hội thoại nào.</>
              )}
            </div>
          )}
          {notMapped && items.length > 0 && !q && <div className="flex flex-col items-center gap-2 px-6 py-4 text-center text-xs text-muted-foreground"><NotMapped /></div>}
        </div>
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
            subtitle={detail.subtitle}
            insert={ask}
            onAnswered={() => router.push(detail.afterHref, { scroll: false })}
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
              <>
                <span className="hidden md:flex">
                  <StepButton href={detail.prevHref} label="Hội thoại trước (K)"><ChevronUp /></StepButton>
                  <StepButton href={detail.nextHref} label="Hội thoại sau (J)"><ChevronDown /></StepButton>
                </span>
                <Button size="sm" variant={actionLabel === "Tạo request" ? "default" : "outline"} className="xl:hidden" onClick={() => setPanelOpen(true)}>
                  <SquarePen className="max-sm:hidden" /> {actionLabel}
                </Button>
              </>
            }
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground">
            <MessagesSquare className="size-10 text-muted-foreground/60" />
            {!hasChannel ? (
              <p>Chưa nối trang Pancake nào. Quản trị vào <b className="text-foreground">Quản trị › Tích hợp</b> để thêm trang và webhook.</p>
            ) : selectedId ? (
              <p>Không tìm thấy hội thoại này.</p>
            ) : firstHref ? (
              <>
                <Button asChild><Link href={firstHref} scroll={false}>Mở khách đầu tiên</Link></Button>
                <p className="text-xs">Phím tắt: <kbd className="rounded border px-1">J</kbd> / <kbd className="rounded border px-1">K</kbd> hội thoại sau / trước</p>
              </>
            ) : <p>Chưa chọn hội thoại</p>}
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

const ROW = "relative flex gap-3 border-b px-3.5 py-2.5 transition-colors hover:bg-muted/60";
const WARN = "text-orange-700 dark:text-orange-300";

function StepButton({ href, label, children }: { href?: string; label: string; children: React.ReactNode }) {
  return href
    ? <Button asChild size="icon" variant="ghost" aria-label={label} title={label}><Link href={href} scroll={false}>{children}</Link></Button>
    : <Button type="button" size="icon" variant="ghost" aria-label={label} disabled>{children}</Button>;
}

/** Địa chỉ với bộ lọc mới (bỏ hết bộ lọc cũ trong `base`) */
function filterUrl(base: string, flags: Flag[], tags: string[]) {
  const [path, qs] = base.split("?");
  const p = new URLSearchParams(qs);
  for (const f of flags) p.set(f, "1");
  for (const t of tags) p.append("tag", t);
  return p.size ? `${path}?${p}` : path;
}
const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Bộ lọc đang bật, hiện ngay dưới ô tìm; bấm × để bỏ từng cái */
function ActiveFilters({ flags, tags, options, base }: { flags: Flag[]; tags: string[]; options: ChatTag[]; base: string }) {
  if (!flags.length && !tags.length) return null;
  const chip = (key: string, label: React.ReactNode, name: string, href: string) => (
    <Link key={key} href={href} scroll={false} replace aria-label={`Bỏ lọc ${name}`} className="inline-flex h-6 items-center gap-1 rounded-full border bg-background pr-1.5 pl-2 text-xs font-medium hover:bg-muted">{label}<X className="size-3 text-muted-foreground" /></Link>
  );
  return (
    <div className="flex flex-wrap gap-1.5" aria-label="Đang lọc">
      {flags.map((f) => chip(f, FLAG_LABEL[f], FLAG_LABEL[f], filterUrl(base, toggle(flags, f), tags)))}
      {tags.map((t) => chip(`tag-${t}`, <><span className="size-2 rounded-full bg-muted-foreground" style={{ backgroundColor: options.find((o) => o.text === t)?.color }} />{t}</>, t, filterUrl(base, flags, toggle(tags, t))))}
    </div>
  );
}

/** Nút Lọc: mỗi lựa chọn là 1 tham số trên địa chỉ; bấm nhiều cái liên tiếp không phải mở lại. Tag: có một trong các tag đã chọn */
function FilterMenu({ flags, tags, options, base }: { flags: Flag[]; tags: string[]; options: ChatTag[]; base: string }) {
  const router = useRouter();
  const [now, setNow] = useState({ flags, tags });
  const key = filterUrl("", flags, tags);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setNow({ flags, tags }), [key]);
  const [counts, setCounts] = useState<Awaited<ReturnType<typeof chatTagCounts>>>();
  const [side, setSide] = useState<"right" | "bottom">("bottom");
  const go = (next: typeof now) => {
    setNow(next);
    router.replace(filterUrl(base, next.flags, next.tags), { scroll: false });
  };
  const n = now.flags.length + now.tags.length;
  const check = (f: Flag, count?: number) => (
    <label key={f} className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-1.5 text-sm hover:bg-muted md:min-h-8">
      <input type="checkbox" className="size-4" checked={now.flags.includes(f)} onChange={() => go({ ...now, flags: toggle(now.flags, f) })} />
      <span className="flex-1">{FLAG_LABEL[f]}</span>
      {count !== undefined && <span className="text-xs text-muted-foreground tabular-nums">{count.toLocaleString("vi-VN")}</span>}
    </label>
  );
  return (
    <Popover onOpenChange={(o) => {
      if (!o) return;
      setSide(window.innerWidth >= 768 ? "right" : "bottom");
      void chatTagCounts().then(setCounts, () => undefined);
    }}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant={n ? "secondary" : "outline"}><ListFilter /> Lọc{n > 0 && ` (${n})`}</Button>
      </PopoverTrigger>
      <PopoverContent side={side} align={side === "right" ? "start" : "end"} sideOffset={10} collisionPadding={8} aria-label="Lọc hội thoại" className="max-h-(--radix-popover-content-available-height) w-[min(26rem,calc(100vw-1rem))] gap-1 overflow-y-auto">
        <div className="grid grid-cols-2 gap-x-2">{(["inbox", "comment", "ad", "none", "contact", "wait", "urgent"] as Flag[]).map((f) => check(f))}</div>
        {options.length > 0 && (
          <div className="space-y-2 border-t pt-1.5">
            {check("untagged", counts?.untagged)}
            {TAG_GROUPS.map((g) => {
              const list = options.filter((t) => t.group === g);
              return list.length > 0 && (
                <div key={g} className="flex gap-2 px-1.5">
                  <span className="w-20 shrink-0 pt-1.5 text-xs font-medium text-muted-foreground">{TAG_GROUP_LABEL[g]}</span>
                  <div role="group" aria-label={TAG_GROUP_LABEL[g]} className="flex min-w-0 flex-wrap gap-1.5">
                    {list.map((t) => {
                      const on = now.tags.includes(t.text), c = tagTone(t.color), m = counts?.tags[t.text];
                      return (
                        <button
                          key={t.text} type="button" aria-pressed={on} aria-label={t.text} title={t.text} onClick={() => go({ ...now, tags: toggle(now.tags, t.text) })}
                          className={cn("inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap md:h-7", on && "font-semibold")}
                          style={on ? { backgroundColor: c.bg, color: c.fg } : { backgroundColor: `color-mix(in srgb, ${c.bg} 14%, transparent)` }}
                        >
                          {shortTag(t)}{!!m && <span className="font-normal tabular-nums">{m.toLocaleString("vi-VN")}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {n > 0 && <Button type="button" variant="ghost" size="sm" className="mt-1 self-start" onClick={() => go({ flags: [], tags: [] })}><X /> Bỏ lọc</Button>}
      </PopoverContent>
    </Popover>
  );
}

/** Nội dung 1 dòng hội thoại. `tick`: đang chọn nhiều (true / false); undefined = không chọn được */
function RowBody({ i, tick }: { i: InboxItem; tick?: boolean }) {
  // Dòng hẹp: 2 tag chỉ khi đủ chỗ cho cả hai tên
  const shown = i.meta || (i.tags[0]?.text.length ?? 0) + (i.tags[1]?.text.length ?? 0) > 21 ? 1 : 2;
  return (
    <>
      <span className={cn("relative mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-ring", tick === undefined ? i.tone : tick ? "bg-primary text-primary-foreground" : "border-2 border-input bg-card")}>
        {tick === undefined ? i.initials : tick && <Check className="size-4" />}
        {tick === undefined && i.type === "COMMENT" && (
          <span className="absolute -right-1 -bottom-0.5 rounded-full bg-card p-0.5" title="Comment">
            <MessageCircle className={cn("size-3", WARN)} />
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("truncate text-sm", i.awaiting ? "font-semibold" : "font-medium")}>{i.name}</span>
          <span className={cn("shrink-0 text-xs", i.urgent ? cn("font-semibold", WARN) : "text-muted-foreground")}>{i.time}</span>
        </span>
        <span className={cn("block truncate text-[13px]", i.awaiting ? "font-medium" : "text-muted-foreground")}>{i.ours && <Reply className="mr-1 inline size-3.5 align-[-2px] text-muted-foreground" role="img" aria-label="Bên mình nhắn" />}{i.snippet}</span>
        <span className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden" title={[i.meta, ...i.tags.map((t) => t.text)].filter(Boolean).join(" · ") || undefined}>
            {i.meta && <span className={cn("truncate", i.tags.length > 0 && "min-w-12 shrink")}>{i.meta}</span>}
            {i.tags.slice(0, shown).map((t) => <TagLabel key={t.id} t={t} className="h-[18px] min-w-0 shrink rounded px-1.5 text-[11px]" />)}
            {i.tags.length > shown && <span className="shrink-0">+{i.tags.length - shown}</span>}
          </span>
          {i.hasContact && <span title="Có SĐT / email"><Phone className="size-3" aria-label="Có SĐT / email" /></span>}
          {i.assignee ? <span className="max-w-28 shrink-0 truncate" title="Người được gán trên Pancake">{i.assignee}</span> : i.unassigned && i.status === "NEW" && <span className={cn("shrink-0 font-medium", WARN)}>Chưa gán</span>}
        </span>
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
        {PICK_IGNORE_REASONS.map((r) => <DropdownMenuItem key={r} onSelect={() => onPick(r)}>{IGNORE_REASON_LABEL[r]}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ================= Panel xử lý ================= */

const AI_TOAST = "lead-ai-fill";

function LeadPanel({ d, sales, sources, selfOnly, tours, ai, onAsk }: { d: LeadDetail; onAsk: (text: string) => void; sales: SalesOpt[]; sources: string[]; selfOnly: boolean; tours?: TourOption[]; ai: ReturnType<typeof useAiQuote> }) {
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
  /** Ô AI vừa điền: tô nền để sales biết chỗ cần đọc lại */
  const [byAi, setByAi] = useState<Set<string>>(new Set());
  const tint = (k: string) => (byAi.has(k) ? "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-500/10" : undefined);
  const [notes, setNotes] = useState(d.customerNotes);
  /** Ô Khoảng thời gian không điều khiển: đổi key để điền chữ mới */
  const [dateText, setDateText] = useState({ key: 0, value: "" });
  /** Ô tour mẫu không điều khiển: đổi key để chọn tour AI gợi ý (giữ chữ Ref package đang có) */
  const [tourPick, setTourPick] = useState({ key: 0, id: "", ref: d.tagRef ?? "" });
  const [aiPending, setAiPending] = useState(false);
  /** Đã đọc chat bằng AI cho lần mở này: bấm báo giá không đọc lại, giữ chỗ sales vừa sửa */
  const aiRead = useRef(false);
  /** Ô không điều khiển (quốc tịch, khoảng thời gian): chỉ cần biết trống hay không */
  const [hasNat, setHasNat] = useState(!!nat.value);
  const [hasDateText, setHasDateText] = useState(false);
  useEffect(() => setHasNat(!!nat.value), [nat]);
  const [source, setSource] = useState(d.defaultSource);
  const [note, setNote] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [salesId, setSalesId] = useState(selfOnly ? (sales[0]?.id ?? "") : (d.suggestedSalesId ?? ""));
  const [withPerson, setWithPerson] = useState(true);
  const code = useTourCode({ name, sales: sales.find((x) => x.id === salesId), start: travelStart });
  const [linkOpen, setLinkOpen] = useState(false);
  const [ref, setRef] = useState("");
  const open = d.status === "NEW" || d.status === "IGNORED";

  /** Chỉ gợi ý câu hỏi sau khi AI đọc chat: trước đó ô trống chưa chắc là khách chưa nói */
  const [ask, setAsk] = useState(false);
  const missing = ask
    ? ASK.filter((a) => ({ nat: !hasNat, pax: !pax.trim(), when: !travelStart && !hasDateText, days: !days.trim(), phone: !phone.trim() })[a.key])
    : [];

  // Rời hội thoại / đã tạo request thì nút Hoàn tác của lần điền không còn tác dụng
  useEffect(() => () => void toast.dismiss(AI_TOAST), []);

  const goNext = () => router.push(d.afterHref, { scroll: false });
  const unclear = unclearItems(note);
  const salesName = sales.find((x) => x.id === salesId)?.name;

  const create = (fd: FormData, quote = false) =>
    start(async () => {
      setError(undefined);
      if (quote) {
        // Một lần bấm: chưa đọc chat thì AI điền các ô trống trước, rồi đi tiếp bằng form vừa điền
        const read = d.aiFill && !aiRead.current ? await aiFill(true) : undefined;
        if (formRef.current) fd = new FormData(formRef.current);
        const missing = missingForQuote({
          travelStart: String(fd.get("travelStart") ?? ""), pax: paxOf(String(fd.get("pax") ?? "")) || undefined, days: Number(fd.get("days")) || undefined,
          tourProductId: String(fd.get("tourProductId") ?? ""), customerNotes: String(fd.get("customerNotes") ?? ""), refPackage: String(fd.get("refPackage") ?? ""),
        });
        if (missing.length) return setError(read?.error ? `${read.error}. Còn thiếu ${missing.join(", ")}` : `Chưa báo giá được, ${d.aiFill ? "khách chưa nói" : "thiếu"} ${missing.join(", ")}`);
      }
      const res = await createLeadFromChat(d.id, {}, fd);
      if (res.fieldErrors) return setErrors(res.fieldErrors);
      setErrors({});
      if (res.error) return setError(res.error);
      const salesName = sales.find((s) => s.id === fd.get("salesId"))?.name;
      toast.success(`Đã tạo request cho ${fd.get("customerName")}`, {
        description: salesName && !selfOnly ? `Đã giao ${salesName} — sales nhận được thông báo` : undefined,
        duration: 10_000,
        action: res.requestId && res.undoable && !quote ? { label: "Hoàn tác", onClick: () => void undoCreate(res.requestId!) } : undefined,
        cancel: res.requestId ? { label: "Mở", onClick: () => router.push(`/requests/${res.requestId}`) } : undefined,
      });
      toastNotice(res);
      if (quote && res.requestId) {
        const q = await startAiQuote(res.requestId, { conversationId: d.id });
        if (q.error) toast.error(q.error);
        // Ở lại hội thoại này: panel chuyển sang tiến độ
        return router.refresh();
      }
      goNext();
    });
  const undoCreate = async (requestId: string) => {
    const r = await undoCreateLead(requestId).catch(() => ({ error: "Chưa hoàn tác được, thử lại" }));
    if (r.error) return void toast.error(r.error);
    toast.success("Đã xoá request vừa tạo");
    router.push(d.selfHref, { scroll: false });
  };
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
      toast.success("Đã khôi phục hội thoại");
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
  const aiFill = async (quiet = false): Promise<{ error?: string } | undefined> => {
    const fail = (error: string) => { if (!quiet) setError(error); return { error }; };
    setError(undefined);
    setAiPending(true);
    try {
      const res = await aiFillLead(d.id);
      if (res.error || !res.fill) return fail(res.error ?? "AI không đọc được, thử lại");
      aiRead.current = true;
      const f = formRef.current ? new FormData(formRef.current) : undefined;
      const now = {
        customerName: name, nationality: String(f?.get("nationality") ?? ""), pax, travelStart, days, customerNotes: notes,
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
      if (!filled.length) setAsk(true);
      if (!filled.length) { if (!quiet) toast("AI không tìm thêm được thông tin cho các ô còn trống"); return; }
      const apply = (p: typeof patch, tour: { id: string; ref: string } | undefined) => {
        if (p.customerName !== undefined) setName(p.customerName);
        if (p.nationality !== undefined) setNationality(p.nationality);
        if (p.pax !== undefined) setPax(p.pax);
        if (p.travelStart !== undefined) setTravelStart(p.travelStart);
        if (p.days !== undefined) setDays(p.days);
        if (p.customerNotes !== undefined) setNotes(p.customerNotes);
        if (p.travelDateText !== undefined) setHasDateText(!!p.travelDateText.trim());
        if (p.travelDateText !== undefined) setDateText((t) => ({ key: t.key + 1, value: p.travelDateText! }));
        if (p.phone !== undefined) setPhone(p.phone);
        if (p.email !== undefined) setEmail(p.email);
        if (p.source !== undefined) setSource(p.source);
        if (p.note !== undefined) setNote(p.note);
        if (tour) setTourPick((t) => ({ key: t.key + 1, ...tour }));
        if (p.phone !== undefined || p.email !== undefined) void check(p.phone ?? phone, p.email ?? email);
      };
      // flushSync: Tạo và báo giá bằng AI đọc lại form ngay sau khi điền
      flushSync(() => {
        setByAi(new Set(Object.keys(patch)));
        setAsk(true);
        apply(patch, pickedTour && { id: pickedTour.id, ref: refNow.trim() || durationCode(pickedTour.durationDays) });
      });
      // Ô trong khối gập vừa được điền → mở ra cho thấy
      if ((patch.note !== undefined && !unclearItems(patch.note).length) || patch.source !== undefined) setMoreOpen(true);
      if (quiet) return;
      const undo = Object.fromEntries(Object.keys(patch).map((k) => [k, now[k as keyof typeof now]])) as typeof patch;
      toast.success(`AI đã điền ${filled.join(", ")}`, {
        id: AI_TOAST,
        description: pickedTour ? `Tour mẫu: ${pickedTour.name}${res.fill.tourReason ? ` (${res.fill.tourReason})` : ""}. Kiểm tra lại trước khi tạo request` : "Kiểm tra lại trước khi tạo request",
        duration: 15_000,
        // Góc dưới phải là các nút Tạo request
        position: "top-center",
        action: { label: "Hoàn tác", onClick: () => { setByAi(new Set()); apply(undo, pickedTour && { id: now.tourProductId ?? "", ref: refNow }); } },
      });
    } catch {
      return fail("Không đọc được, thử lại");
    } finally {
      setAiPending(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!open ? (
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
          <h2 className="pr-8 text-base font-semibold xl:pr-0">Request</h2>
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
            <InfoTip>Khách hỏi thêm một chuyến khác: hội thoại mở lại form Tạo request, chuyến hiện tại giữ đoạn chat tới lúc này.</InfoTip>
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
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
            <div className="flex min-h-8 items-center justify-between gap-2 pr-8 xl:pr-0">
              <h2 className="text-base font-semibold">Tạo request</h2>
              {d.aiFill && (
                <span className="inline-flex items-center">
                  <Button type="button" size="sm" variant="outline" className={AI_TONE} onClick={() => aiFill()} disabled={pending || aiPending}>
                    <Sparkles /> {aiPending ? "AI đang đọc chat…" : "AI điền"}
                  </Button>
                  <InfoTip>AI đọc đoạn chat của đợt này (đã che email, số điện thoại) rồi điền các ô còn trống: tên (thay tên Facebook nếu khách tự xưng tên khác), quốc tịch, số khách, ngày đi, số ngày, notes của khách (đủ ý, theo nhóm), tour mẫu (chỉ khi khớp rõ), nguồn (khi khách nói biết công ty từ đâu), ghi chú nội bộ (thông tin còn thiếu để báo giá). SĐT / email lấy thẳng từ chat khi chỉ có đúng một. Ô nền vàng là ô AI vừa điền, xem lại trước khi tạo request.</InfoTip>
                </span>
              )}
            </div>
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

            {missing.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-orange-700 dark:text-orange-300">Hỏi khách</span>
                {missing.map((a) => (
                  <button key={a.key} type="button" className={cn(chipCls(false), "h-7 text-xs")} title={a.text} onClick={() => onAsk(a.text)}><Plus className="size-3" /> {a.label}</button>
                ))}
              </div>
            )}
            {unclear.length > 0 && (
              <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-500/10 dark:text-amber-100">
                <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="size-4" /> Khách chưa nói rõ ({unclear.length})</p>
                <ul className="list-disc pl-5">{unclear.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            )}
            <CustomerField id={id("customer")} form={cus} compact what="request" error={errors.customerId} onLink={(t) => link(t.requestId, t.label)} linking={pending} />
            {!!d.samePerson?.free.length && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 size-4" checked={withPerson} onChange={(e) => setWithPerson(e.target.checked)} />
                <span>Gắn luôn {d.samePerson.free.length} hội thoại khác của người này ({[...new Set(d.samePerson.free)].map((t) => TYPE_LABEL[t] ?? t).join(", ")})</span>
              </label>
            )}
            <input type="hidden" name="samePerson" value={withPerson ? "1" : "0"} />
            <div className="grid grid-cols-2 gap-x-2.5 gap-y-2.5 [&>*]:min-w-0 [&_input:not([type=hidden])]:h-9 [&_label]:text-xs [&_label]:text-muted-foreground">
              <Field label="Tên khách *" htmlFor={id("name")} error={errors.customerName ?? (cus.match ? undefined : errors.customerId)} className="col-span-2">
                <div className="flex gap-1.5">
                  <Input id={id("name")} name="customerName" className={tint("customerName")} value={name} onChange={(e) => setName(e.target.value)} />
                  {cus.pick.kind === "none" && (
                    <CustomerPicker
                      id={id("customer")} value={cus.pick} onChange={cus.choose}
                      trigger={<Button id={id("customer")} type="button" size="icon" variant="outline" className="size-9 shrink-0" aria-label="Chọn khách có sẵn" title="Chọn khách có sẵn"><Search /></Button>}
                    />
                  )}
                </div>
              </Field>
              <Field label="Phone / WhatsApp" htmlFor={id("phone")}>
                <Input id={id("phone")} name="phone" className={tint("phone")} value={phone} onChange={(e) => setPhone(e.target.value)} onBlur={() => check()} />
                <Suggest values={d.phones} current={phone} onPick={(v) => { setPhone(v); check(v, email); }} />
              </Field>
              <Field label="Email" htmlFor={id("email")} error={errors.email}>
                <Input id={id("email")} name="email" type="email" className={tint("email")} title={email} value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => check()} />
                <Suggest values={d.emails} current={email} onPick={(v) => { setEmail(v); check(phone, v); }} />
              </Field>
              <Field label="Quốc tịch" htmlFor={id("nat")} error={errors.nationality}>
                <NationalitySelect key={nat.key} id={id("nat")} defaultValue={nat.value} onChange={(v) => setHasNat(!!v)} className={tint("nationality")} />
              </Field>
              <Field label="Số khách" htmlFor={id("pax")} error={errors.pax} info="Gồm cả trẻ em">
                <Input id={id("pax")} name="pax" className={tint("pax")} value={pax} placeholder="2 hoặc 4-6" onChange={(e) => setPax(e.target.value)} />
              </Field>
              <TravelDatesFields key={`dates-${dateText.key}`} defaultText={dateText.value} className="col-span-2 gap-x-2.5 gap-y-2.5" idPrefix={`${uid}-`} start={travelStart} setStart={setTravelStart} days={days} setDays={setDays} errors={errors} tint={tint} onText={(v) => setHasDateText(!!v.trim())} />
              <div className={cn("col-span-2", byAi.has("tourProductId") && "[&_select]:border-amber-300 [&_select]:bg-amber-50 dark:[&_select]:border-amber-800 dark:[&_select]:bg-amber-500/10")}>
                {tours ? (
                  <TourPackageField key={`tour-${tourPick.key}`} tours={tours} idPrefix={`${uid}-`} days={Number(days) || d.tagDays} defaultTourId={tourPick.id || undefined} defaultRef={tourPick.ref} error={errors.tourProductId} />
                ) : (
                  <Field label="Ref package" htmlFor={id("ref")}>
                    <Input id={id("ref")} name="refPackage" placeholder="5D4N" defaultValue={d.tagRef} />
                  </Field>
                )}
              </div>
              {selfOnly ? (
                <input type="hidden" name="salesId" value={salesId} />
              ) : (
                <Field label="Sales phụ trách *" htmlFor={id("sales")} error={errors.salesId} className="col-span-2" info="Số trong ngoặc: request đang mở của sales đó. Chọn sẵn người được gán trên Pancake (nếu đã ghép ở Quản trị › Tích hợp)">
                  <NativeSelect id={id("sales")} name="salesId" value={salesId} onChange={(e) => setSalesId(e.target.value)}>
                    <option value="">— Chọn sales —</option>
                    {sales.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.load})</option>)}
                  </NativeSelect>
                </Field>
              )}
              <Field label="Notes của khách" htmlFor={id("cnotes")} className="col-span-2" info="Lấy từ tin nhắn của khách — sửa gọn lại nếu cần">
                <Textarea id={id("cnotes")} name="customerNotes" className={cn("max-h-60", tint("customerNotes"))} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
            </div>
            <details className="group" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-xs text-muted-foreground hover:text-foreground">
                <span className="truncate">{["Thêm chi tiết", source || "chưa rõ nguồn", `nhận ${d.receivedAt.split("-").reverse().join("/")}`, code.value].filter(Boolean).join(" · ")}</span>
                <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-2 grid grid-cols-2 gap-2.5 [&>*]:min-w-0 [&_input:not([type=hidden])]:h-9 [&_label]:text-xs [&_label]:text-muted-foreground">
                <Field label="Nguồn" htmlFor={id("source")}>
                  <NativeSelect id={id("source")} name="source" className={tint("source")} value={source} onChange={(e) => setSource(e.target.value)}>
                    <option value="">—</option>
                    {sources.map((x) => <option key={x}>{x}</option>)}
                  </NativeSelect>
                </Field>
                <Field label="Ngày nhận" htmlFor={id("received")} error={errors.receivedAt} info="Ngày khách mở đầu đợt trao đổi này">
                  <Input id={id("received")} name="receivedAt" type="date" defaultValue={d.receivedAt} />
                </Field>
                <Field label="Ads ID" htmlFor={id("ad")} error={errors.adId} className="col-span-2" info="Quảng cáo gần nhất khách bấm để nhắn (Pancake)">
                  <Input id={id("ad")} name="adId" defaultValue={d.adId} className="font-mono" inputMode="numeric" />
                  {d.adName && <p className="mt-1 text-xs text-muted-foreground">{d.adName}</p>}
                </Field>
                <TourCodeField code={code} id={id("code")} error={errors.code} className="col-span-2" noSalesHint="Chọn sales phụ trách để có tag sales trong code" />
                <Field label="Ghi chú nội bộ" htmlFor={id("lnotes")} className="col-span-2">
                  <Textarea id={id("lnotes")} name="note" className={tint("note")} rows={note ? 4 : 2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lưu thành ghi chú nội bộ đầu tiên của request" />
                </Field>
              </div>
            </details>
          </div>

          <div className="space-y-2 border-t bg-card p-3">
            {Object.keys(errors).length > 0 && <p role="alert" className="text-xs text-destructive">{Object.values(errors).join(" · ")}</p>}
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? "Đang xử lý…" : !selfOnly && salesName ? `Tạo request cho ${salesName}` : "Tạo request"}
            </Button>
            {d.aiQuote && (
              <div className="flex items-center gap-1">
                <Button type="button" variant="outline" className={cn("flex-1", AI_TONE)} disabled={pending || aiPending} onClick={() => formRef.current && create(new FormData(formRef.current), true)}>
                  <Sparkles /> {aiPending ? "AI đang đọc chat…" : "Tạo và báo giá bằng AI"}
                </Button>
                <InfoTip>AI đọc chat điền các ô còn trống (ô đã ghi giữ nguyên), tạo request, lên chương trình từ tour mẫu, tính giá và soạn tin (1–3 phút, mở khách khác vẫn chạy). Khách chưa nói ngày đến, số khách hoặc số ngày thì dừng để bổ sung, chưa tạo request. Kết quả là báo giá nháp và tin nháp: không gửi gì cho khách.</InfoTip>
              </div>
            )}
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
                  <Button type="button" variant="outline" className="flex-1" disabled={pending} title="Không phải chuyến mới: chat trở về chuyến trước" onClick={() => ignore()}><X /> Bỏ qua</Button>
                ) : (
                  <IgnoreMenu disabled={pending} onPick={ignore} trigger={<Button type="button" variant="outline" className="flex-1"><X /> Bỏ qua <ChevronDown className="size-3.5" /></Button>} />
                ))}
              </div>
            )}
          </div>
        </form>
      )}
    </div>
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
