"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, CheckCheck, Copy, Download, ExternalLink, Paperclip, Send, Sparkles, UserRound } from "lucide-react";
import { toast } from "sonner";
import { redraftAiQuote, sendAiQuote, type AiQuoteView } from "@/app/actions/ai-quote";
import { draftChatReply, markChatAnswered, sendChatReply, syncChatHistory } from "@/app/actions/chat";
import { NativeSelect } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { Pill } from "@/components/lean";
import { amountsOff } from "@/lib/domain/ai-quote";
import { missingFacts, type ReplyFacts } from "@/lib/domain/chat-reply";
import type { ChatConversationView } from "@/lib/integrations/chat";
import { cn } from "@/lib/utils";

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });

export interface ChatTemplateOption {
  id: string;
  name: string;
  /** Nội dung đã điền biến của chuyến đi */
  body: string;
}

/**
 * Khung chat 1 hội thoại Pancake: toàn bộ tin đã nhận, tải lịch sử cũ, và (nếu được phép) ô trả lời.
 * Điều hành / người không có quyền trả lời chỉ xem.
 */
export function ChatThread({
  conv,
  canReply,
  canSync,
  outside24h,
  hoursSince,
  templates = [],
  pancakeUrl,
  maxHeight = "60svh",
  fill = false,
  headerStart,
  headerEnd,
  readOnlyNote,
  sendDisabledReason,
  aiReply = false,
  quote: anyQuote,
  onQuoteChange,
}: {
  conv: ChatConversationView;
  canReply: boolean;
  canSync: boolean;
  /** Đã quá 24h kể từ tin cuối của khách (inbox) — Facebook có thể từ chối tin */
  outside24h: boolean;
  hoursSince?: number;
  templates?: ChatTemplateOption[];
  pancakeUrl?: string;
  maxHeight?: string;
  /** Chiếm hết chiều cao khung chứa (hộp thư 3 cột), không viền */
  fill?: boolean;
  /** Nút đặt trước tên khách (vd. quay lại danh sách trên điện thoại) */
  headerStart?: React.ReactNode;
  /** Nút thêm ở đầu khung (vd. mở panel xử lý trên màn nhỏ) */
  headerEnd?: React.ReactNode;
  /** Ghi chú thay cho ô trả lời khi không được trả lời (mặc định: chỉ xem cho điều hành) */
  readOnlyNote?: string;
  /** Có ô trả lời nhưng khoá nút gửi (vd. feature flag chatReply tắt) */
  sendDisabledReason?: string;
  /** Có nút AI soạn tin (cờ aiAssist + khoá Claude API) */
  aiReply?: boolean;
  /** Báo giá bằng AI của khách này: tin nháp có giá nằm sẵn trong ô trả lời */
  quote?: AiQuoteView;
  onQuoteChange?: (r: AiQuoteView | undefined) => void;
}) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const draftKey = `chat-draft:${conv.id}`;
  const [text, setTextState] = useState("");
  // Bản nháp theo hội thoại (chuyển qua lại không mất chữ đang gõ)
  useEffect(() => {
    try {
      setTextState(localStorage.getItem(draftKey) ?? "");
    } catch {
      /* trình duyệt chặn lưu trữ */
    }
  }, [draftKey]);
  const setText = (v: string) => {
    setTextState(v);
    try {
      if (v) localStorage.setItem(draftKey, v);
      else localStorage.removeItem(draftKey);
    } catch {
      /* bỏ qua */
    }
  };
  const [tplId, setTplId] = useState("");
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [sending, startSend] = useRun();
  const [syncing, startSync] = useRun();
  const [marking, startMark] = useRun();
  const [drafting, startDraft] = useRun();
  /** Bản nháp AI vừa điền + điều cần kiểm — hết khi gửi xong hoặc xoá trắng ô */
  const [ai, setAi] = useState<{ draft: string; note?: string; warnings: string[]; facts?: ReplyFacts }>();
  /** Chặn gửi trùng: Ctrl + Enter bấm liên tiếp nhanh hơn lúc nút kịp khoá */
  const busy = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const [wantLock, setLock] = useState(true);
  // Khách có nhiều hội thoại: tin chỉ vào hội thoại đã dùng để báo giá
  const quote = anyQuote?.conversationId === conv.id ? anyQuote : undefined;
  /** Chưa đủ giá thì chỉ gửi tin, không khoá bản và không đưa link giá thiếu cho khách */
  const lock = wantLock && !quote?.incomplete;
  const qm = quote?.message, qkey = `quote-msg:${conv.id}`;
  /** Tin báo giá đang nằm trong ô trả lời (khác: sales đã thay bằng tin khác) */
  const [usingQuote, setUsingQuote] = useState(false);
  const fillQuoteText = (msg = qm) => {
    if (!msg) return;
    setText(msg);
    setTplId("");
    setAi(undefined);
    setUsingQuote(true);
    try { localStorage.setItem(qkey, msg); } catch { /* bỏ qua */ }
  };
  // Tin mới soạn xong → điền vào ô trả lời một lần, thay tin báo giá cũ chưa sửa (giá cũ); ô đang có chữ của sales thì để nút cho sales tự lấy
  useEffect(() => {
    if (!qm) return setUsingQuote(false);
    let last: string | null = null, typed = "";
    try { last = localStorage.getItem(qkey); typed = localStorage.getItem(draftKey) ?? ""; } catch { /* bỏ qua */ }
    if (last === qm) return setUsingQuote(!!typed.trim());
    if (!typed.trim() || typed === last) fillQuoteText();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qm, qkey, draftKey]);
  const rv = quote?.quote;
  const offPrice = usingQuote && !quote?.incomplete ? amountsOff(text, rv?.price, conv.messages.filter((m) => m.fromCustomer).map((m) => m.body ?? "").join("\n")) : [];

  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [conv.messages.length]);

  const send = () => {
    if (busy.current || !text.trim() || sendDisabledReason) return;
    busy.current = true;
    startSend(async () => {
      setError(undefined);
      const failed = () => ({ error: "Không gửi được — kiểm tra mạng rồi thử lại" });
      const res: { error?: string; notice?: string } = usingQuote && quote
        ? await sendAiQuote(quote.id, text, { lock, via: "PANCAKE" }).catch(failed)
        : await sendChatReply(conv.id, text, tplId || undefined).catch(failed);
      busy.current = false;
      if (res.error) setError(res.error);
      else {
        setText("");
        setAi(undefined);
        setTplId("");
        setInfo(undefined);
        setUsingQuote(false);
        if (res.notice) toast.warning(res.notice);
        if (quote) onQuoteChange?.({ ...quote, message: undefined });
        router.refresh();
      }
    });
  };
  /** Tắt Gửi tin từ app: chép tin (kèm link, khoá bản) để dán sang Pancake */
  const copyQuote = () =>
    startSend(async () => {
      if (!quote) return;
      setError(undefined);
      const res = await sendAiQuote(quote.id, text, { lock, via: "COPY" });
      if (res.error || !res.text) return setError(res.error ?? "Chưa chép được, thử lại");
      setText(res.text);
      const copied = await navigator.clipboard?.writeText(res.text).then(() => true, () => false);
      if (copied) toast.success(lock ? `Đã chép tin kèm link, RV${rv?.revision} đã khoá` : "Đã chép tin");
      else toast.warning("Trình duyệt không cho chép: chọn chữ trong ô rồi chép tay");
      if (res.notice) toast.warning(res.notice);
      router.refresh();
    });
  const redraft = () =>
    startDraft(async () => {
      if (!quote) return;
      setError(undefined);
      const before = text, edited = before.trim() !== (qm ?? "").trim();
      const res = await redraftAiQuote(quote.id);
      if (res.error || !res.run?.message) return setError(res.error ?? "AI chưa soạn được tin, thử lại");
      onQuoteChange?.(res.run);
      fillQuoteText(res.run.message);
      if (edited) toast("AI đã thay nội dung trong ô trả lời", { action: { label: "Hoàn tác", onClick: () => setText(before) } });
      router.refresh();
    });
  const answered = () =>
    startMark(async () => {
      setError(undefined);
      const res = await markChatAnswered(conv.id);
      if (res.error) setError(res.error);
      else router.refresh();
    });
  /** AI viết nháp vào ô trả lời, không gửi. Ô đang có chữ của sales thì thay nhưng Hoàn tác được; nháp chưa sửa mà bấm lại = viết cách khác */
  const draft = () =>
    startDraft(async () => {
      setError(undefined);
      const before = text;
      const res = await draftChatReply(conv.id, !!ai && before.trim() === ai.draft);
      if (res.error || !res.draft) return setError(res.error ?? "AI chưa soạn được tin, thử lại");
      setText(res.draft);
      setUsingQuote(false);
      setTplId("");
      setAi({ draft: res.draft, note: res.note, warnings: res.warnings ?? [], facts: res.facts });
      input.current?.focus();
      if (before.trim()) toast("AI đã thay nội dung trong ô trả lời", { action: { label: "Hoàn tác", onClick: () => { setText(before); setAi(undefined); } } });
    });
  /** Chèn mẫu vào chỗ con trỏ — không ghi đè chữ đang soạn */
  const insertTemplate = (body: string) => {
    if (!text.trim()) return setText(body);
    const at = input.current?.selectionEnd ?? text.length;
    const before = text.slice(0, at).trimEnd(), after = text.slice(at).trimStart();
    setText([before, body, after].filter(Boolean).join("\n\n"));
  };
  const sync = () =>
    startSync(async () => {
      setError(undefined);
      const res = await syncChatHistory(conv.id);
      if (res.error) setError(res.error);
      else {
        setInfo(res.added ? `Đã tải thêm ${res.added} tin cũ` : "Không có tin mới hơn từ Pancake");
        router.refresh();
      }
    });

  let lastDay = "";
  return (
    <div className={cn("flex min-w-0 flex-col", fill ? "h-full min-h-0" : "rounded-xl border bg-card")}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          {headerStart}
          <div className="min-w-0">
            <b className="truncate">{conv.customerName ?? "Khách"}</b>{" "}
            <ToneBadge t={conv.type === "COMMENT" ? "amber" : "gray"}>{conv.type === "COMMENT" ? "Comment" : "Inbox"}</ToneBadge>{" "}
            <span className="text-xs text-muted-foreground">{conv.channelName}</span>
            {conv.assignees.length > 0 && (
              <span className="ml-1 inline-flex items-center gap-1 text-xs text-muted-foreground" title="Người được gán trên Pancake">
                <UserRound className="size-3" aria-hidden /> <span className="sr-only">Pancake gán:</span>{conv.assignees.map((a) => a.name).join(", ")}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {headerEnd}
          {canReply && conv.awaiting && (
            <Button size="sm" variant="ghost" onClick={answered} disabled={marking} title="Khách nhắn cuối: đã trả lời qua WhatsApp / điện thoại, hoặc không cần trả lời" aria-label="Bỏ dấu chờ trả lời">
              <CheckCheck /> <span className={cn(fill && "hidden lg:inline")}>Đã trả lời</span>
            </Button>
          )}
          {canSync && (
            <Button
              size="sm"
              variant="ghost"
              onClick={sync}
              disabled={syncing}
              title="Lấy cả tin trước khi nối webhook"
              aria-label={conv.historySyncedAt ? "Tải lại từ Pancake" : "Tải tin cũ từ Pancake"}
            >
              <Download /> <span className={cn(fill && "hidden lg:inline")}>{syncing ? "Đang tải…" : conv.historySyncedAt ? "Tải lại từ Pancake" : "Tải tin cũ từ Pancake"}</span>
            </Button>
          )}
          {pancakeUrl && (
            <Button asChild size="sm" variant="ghost">
              <a href={pancakeUrl} target="_blank" rel="noreferrer" aria-label="Mở trên Pancake" title="Mở trên Pancake">
                <ExternalLink /> <span className={cn(fill && "hidden lg:inline")}>Pancake</span>
              </a>
            </Button>
          )}
        </div>
      </div>
      {conv.type === "COMMENT" && conv.postText && <p className="border-b px-3 py-1.5 text-xs text-muted-foreground">Bài viết: {conv.postText}</p>}

      <div ref={box} className={cn("space-y-1.5 overflow-y-auto px-3 py-3", fill && "min-h-0 flex-1")} style={fill ? undefined : { maxHeight }} role="log" aria-label={`Tin nhắn với ${conv.customerName ?? "khách"}`}>
        {conv.messages.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Chưa có tin nào.</p>}
        {conv.messages.map((m) => {
          const day = dayFmt.format(new Date(m.sentAt));
          const sep = day !== lastDay;
          lastDay = day;
          return (
            <div key={m.id}>
              {sep && <div className="my-2 text-center text-[11px] text-muted-foreground">{day}</div>}
              <div className={cn("flex", m.fromCustomer ? "justify-start pr-10" : "justify-end pl-10")}>
                <div className="max-w-full">
                  <div className={cn("rounded-2xl px-3 py-1.5 text-sm whitespace-pre-wrap break-words", m.fromCustomer ? "rounded-bl-sm bg-muted" : "rounded-br-sm bg-primary/10")}>
                    {m.body}
                    {m.attachments.map((a, i) =>
                      a.url && (a.type ?? "").match(/photo|image|sticker/i) ? (
                        <a key={i} href={a.url} target="_blank" rel="noreferrer" className="mt-1 block">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={a.url} alt={a.name ?? "Ảnh khách gửi"} className="max-h-48 rounded-md" loading="lazy" referrerPolicy="no-referrer" />
                        </a>
                      ) : (
                        <span key={i} className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                          <Paperclip className="size-3" />
                          {a.url ? <a href={a.url} target="_blank" rel="noreferrer" className="underline">{a.name ?? a.type ?? "Tệp"}</a> : a.name ?? a.type ?? "Tệp đính kèm"}
                        </span>
                      ),
                    )}
                  </div>
                  <div className={cn("mt-0.5 text-[11px] text-muted-foreground", !m.fromCustomer && "text-right")}>
                    {m.fromCustomer ? m.senderName ?? "Khách" : m.sentByName ? `${m.sentByName} (từ app)` : m.senderName ?? "Trang"} · {timeFmt.format(new Date(m.sentAt))}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {(error || info) && <p className={cn("border-t px-3 py-1.5 text-sm", error ? "text-destructive" : "text-muted-foreground")}>{error ?? info}</p>}

      {canReply ? (
        <div className="space-y-2 border-t p-3">
          {outside24h && (
            <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              Đã {!hoursSince ? "hơn 24 giờ" : hoursSince >= 48 ? `${Math.floor(hoursSince / 24)} ngày` : `${Math.floor(hoursSince)} giờ`} kể từ tin cuối của khách — quá 24h Facebook có thể từ chối tin. Nên liên hệ qua WhatsApp / email.
            </p>
          )}
          {conv.type === "COMMENT" && <p className="text-xs text-muted-foreground">Trả lời <b>công khai</b> dưới comment gần nhất của khách.</p>}
          {(templates.length > 0 || aiReply) && (
            <div className="flex items-center gap-2">
              {templates.length > 0 && (
                <div className="min-w-0 flex-1">
                  <NativeSelect
                    aria-label="Mẫu tin"
                    value={tplId}
                    onChange={(e) => {
                      setTplId(e.target.value);
                      const t = templates.find((x) => x.id === e.target.value);
                      if (t) insertTemplate(t.body);
                    }}
                  >
                    <option value="">— Chọn mẫu tin —</option>
                    {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </NativeSelect>
                </div>
              )}
              {aiReply && (
                <span className="inline-flex shrink-0 items-center">
                  <Button type="button" size="sm" variant="outline" onClick={draft} disabled={drafting || sending}>
                    <Sparkles /> {drafting ? "AI đang soạn…" : "AI soạn tin"}
                  </Button>
                  <InfoTip>AI đọc đoạn chat (đã che email, số điện thoại), thông tin chuyến và tên tour mẫu rồi viết nháp vào ô trả lời, bằng ngôn ngữ của khách: trả lời, tư vấn và hỏi tiếp điều còn thiếu (ngày đến, số ngày, số khách, vé máy bay, email / WhatsApp). AI không gửi tin, không tự báo giá, không hứa còn chỗ. Bấm lại khi chưa sửa để có cách viết khác.</InfoTip>
                </span>
              )}
            </div>
          )}
          {qm && !usingQuote && (
            <Button type="button" size="sm" variant="outline" onClick={() => fillQuoteText()}><Sparkles /> Dùng tin báo giá RV{rv?.revision}</Button>
          )}
          {usingQuote && quote && rv && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <b className="flex items-center gap-1 font-medium"><Sparkles className="size-3.5" /> Tin nháp</b>
              {quote.incomplete ? (
                <span className="flex items-center gap-1 text-amber-700 dark:text-amber-300"><AlertTriangle className="size-3.5" /> Chưa đủ giá, tin không ghi số tiền
                </span>
              ) : quote.stale ? (
                <span className="flex items-center gap-1 text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="size-3.5" /> RV{rv.revision} đã đổi giá
                </span>
              ) : offPrice.length ? (
                <span className="flex items-center gap-1 text-amber-700 dark:text-amber-300"><AlertTriangle className="size-3.5" /> Không có trong RV{rv.revision}: {offPrice.join(", ")}</span>
              ) : (
                <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><Check className="size-3.5" /> Giá khớp RV{rv.revision}</span>
              )}
              <button type="button" className="font-medium underline disabled:opacity-60" disabled={drafting || sending} onClick={redraft}>{drafting ? "Đang soạn lại…" : "Soạn lại tin"}</button>
              {quote.questions.length > 0 && <span className="flex items-center gap-1 text-amber-700 dark:text-amber-300"><AlertTriangle className="size-3.5" /> Còn {quote.questions.length} câu cần trả lời</span>}
            </p>
          )}
          <div className={cn("flex flex-col gap-2", !usingQuote && "sm:flex-row sm:items-end")}>
            <Textarea
              ref={input}
              aria-label="Nội dung trả lời"
              rows={usingQuote ? 10 : 3}
              className={cn(usingQuote && "max-h-[40svh]")}
              value={text}
              onChange={(e) => { setText(e.target.value); if (!e.target.value.trim()) setUsingQuote(false); }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
              }}
              placeholder="Nhập tin trả lời… (Ctrl + Enter để gửi)"
            />
            {usingQuote && rv && !quote?.incomplete && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4" checked={lock} onChange={(e) => setLock(e.target.checked)} />
                {rv.draft ? `Kèm link chương trình, khoá RV${rv.revision}` : "Kèm link chương trình"}
              </label>
            )}
            {usingQuote && sendDisabledReason ? (
              <Button onClick={copyQuote} disabled={sending || !text.trim()} className="self-end"><Copy /> {sending ? "Đang chép…" : "Chép tin"}</Button>
            ) : (
              <Button onClick={send} disabled={!!sendDisabledReason || sending || !text.trim()} className="self-end" title={sendDisabledReason}>
                <Send /> {sending ? "Đang gửi…" : "Gửi qua Pancake"}
              </Button>
            )}
          </div>
          {ai && text.trim() && (ai.facts || ai.note || ai.warnings.length > 0) && (
            <div className="space-y-1 text-xs">
              {ai.facts && (
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                  {ai.facts.flights === "booked" && <Pill tone="red">Khách nóng · đã có vé máy bay</Pill>}
                  {ai.facts.dates && <span>Ngày đến: <b className="font-medium text-foreground">{ai.facts.dates}</b></span>}
                  {ai.facts.days && <span>Số ngày: <b className="font-medium text-foreground">{ai.facts.days}</b></span>}
                  {ai.facts.pax && <span>Số khách: <b className="font-medium text-foreground">{ai.facts.pax}</b></span>}
                  {ai.facts.flights === "not_booked" && <span>Vé máy bay: <b className="font-medium text-foreground">chưa có, báo giá kèm vé</b></span>}
                  <span>{missingFacts(ai.facts).length ? <>Còn thiếu: <b className="font-medium text-foreground">{missingFacts(ai.facts).join(", ")}</b></> : "Đủ thông tin"}</span>
                </p>
              )}
              {ai.warnings.some((w) => text.includes(w)) && <p className="text-amber-700 dark:text-amber-300">Không có trong chat, kiểm tra lại: {ai.warnings.filter((w) => text.includes(w)).join(", ")}</p>}
              {ai.note && <p className="text-muted-foreground">Lưu ý: {ai.note}</p>}
            </div>
          )}
          {sendDisabledReason && <p className="text-xs text-muted-foreground">{sendDisabledReason}</p>}
          {/\[[a-z_]+\]/.test(text) && <p className="text-xs text-amber-700">Còn chỗ trống chưa điền: {[...text.matchAll(/\[([a-z_]+)\]/g)].map((m) => m[1]).join(", ")}</p>}
        </div>
      ) : (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">{readOnlyNote ?? "Chỉ xem — sales phụ trách / quản lý bán hàng trả lời khách."}</p>
      )}
    </div>
  );
}
