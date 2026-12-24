import Link from "next/link";
import { ArrowRight, Lock } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { NoteComposer } from "@/components/internal-notes-client";
import { NoteBody } from "@/components/note-body";
import { Card, CardContent } from "@/components/ui/card";
import { auditFor, db, type AuditEntry } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { BOOKING_STATUS_LABEL, DOCUMENT_KIND_LABEL, PAYMENT_KIND_LABEL, REQUEST_STATUS_LABEL, ROLE_LABEL } from "@/lib/domain/labels";
import type { Booking, Lead, User } from "@/lib/domain/types";
import { money, moneyCur } from "@/lib/format";
import { canSeeTrip } from "@/lib/rbac";
import { bookingUrl, leadUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { ActivityFilter, ActivityTabs, type ActivityKind } from "./trip-client";

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Khung Hoạt động (ghi chú nội bộ + nhật ký) của 1 chuyến đi. Tách theo giai đoạn:
 * - hồ sơ request (`b` trống): trước khi chốt (+ báo giá cũ); `bk` = booking đã chốt (nếu có) để ghi mốc chốt
 * - booking (`b`): từ lúc chốt; booking cũ không có request thì `r` trống.
 * Dùng ở trang request, Tổng quan booking (cột phải) và ngăn "Hoạt động" trên các mục khác của booking.
 */
export async function TripActivity({ user, r, b, bk, hideFollowUps, className, sticky = true }: {
  user: User;
  r?: Lead;
  /** Booking đang xem (trang booking) */
  b?: Booking;
  /** Booking đã chốt của request (trang request) */
  bk?: Booking;
  /** Tab Follow-up đã có thẻ lịch sử riêng → không lặp lại */
  hideFollowUps?: boolean;
  className?: string;
  /** Dính khi cuộn (cột phải) */
  sticky?: boolean;
}) {
  const d = await db();
  const users = new Map(d.users.map((u) => [u.id, u]));
  const booking = b ?? bk;
  const fus = r ? d.followUps.filter((f) => f.requestId === r.id) : [];
  const docs = b ? d.documents.filter((x) => x.bookingId === b.id) : r ? d.documents.filter((x) => x.requestId === r.id && !x.bookingId) : [];
  const payments = b ? d.payments.filter((p) => p.bookingId === b.id) : [];
  const notes = b ? d.internalNotes.filter((n) => n.bookingId === b.id) : r ? d.internalNotes.filter((n) => n.requestId === r.id && !n.bookingId) : [];
  // Mốc chốt: lúc tạo booking (audit) — báo giá tạo / gửi sau mốc này thuộc nhật ký booking
  const allAudit = await auditFor([r?.id ?? "", booking?.id ?? ""]);
  const closedMark = booking ? (allAudit.find((a) => a.entityId === booking.id && a.action === "create")?.createdAt ?? `${booking.closedAt}T00:00:00.000Z`) : undefined;
  const afterClose = (a: AuditEntry) => !!closedMark && a.createdAt >= closedMark;
  // Báo giá / chat gắn sau khi chốt → nhật ký booking
  const bookingPhaseAction = (a: AuditEntry) => (a.action.startsWith("quote.") || a.action.startsWith("chat.")) && afterClose(a);
  const audit = allAudit.filter((a) =>
    b ? a.entityId === b.id || (!!r && a.entityId === r.id && bookingPhaseAction(a)) : !!r && a.entityId === r.id && !bookingPhaseAction(a),
  );
  const people = d.users.map((u) => ({ id: u.id, name: u.name }));
  const mentionables = d.users
    .filter((u) => u.id !== user.id && canSeeTrip(u, r, b ?? bk))
    .map((u) => ({ id: u.id, name: u.name, role: ROLE_LABEL[u.role] }));

  // human: chữ người viết (ghi chú, nhật ký điều hành, nội dung follow-up) → tab Ghi chú; còn lại → tab Nhật ký
  type Ev = { at: string; kind: ActivityKind; who?: string; title: React.ReactNode; body?: React.ReactNode; mine?: boolean; note?: boolean; human?: boolean; more?: Ev[] };
  const evs: Ev[] = [];
  const day = (s: string) => `${s}T00:00:00.000Z`;
  if (!b && r) {
    evs.push({ at: day(r.receivedAt), kind: "system", title: <>Nhận request{r.source && <> từ <b>{r.source}</b></>}</> });
    if (!hideFollowUps) {
      if (r.quoteSentAt) evs.push({ at: day(r.quoteSentAt), kind: "followup", title: "Gửi báo giá cho khách" });
      fus.forEach((f, i) => evs.push({ at: day(f.date), kind: "followup", who: f.byId, title: <>Follow-up lần {i + 1}{f.noReply && " · không trả lời"}</>, body: f.feedback, human: !!f.feedback }));
    }
    if (bk && closedMark) evs.push({ at: closedMark, kind: "system", title: <>Chốt thành booking <Link href={bookingUrl(bk)} className="font-medium text-primary hover:underline">{bk.bookingNo}</Link> — nhật ký tiếp theo ở booking</> });
  }
  docs.forEach((x) => evs.push({ at: day(x.createdAt), kind: "system", title: <>Thêm {DOCUMENT_KIND_LABEL[x.kind]} {x.label}</> }));
  payments.forEach((p) =>
    evs.push({ at: day(p.date), kind: "payment", title: <>{PAYMENT_KIND_LABEL[p.kind]}: <b>{money(p.amount)}đ</b>{p.currency === "USD" && <> ({p.originalAmount} USD)</>}{p.method && <> · {p.method}</>}</> }),
  );
  if (b) d.opsLogs.filter((l) => l.bookingId === b.id).forEach((l) => evs.push({ at: day(l.date), kind: "ops", who: l.byId, title: "Nhật ký điều hành", body: l.content, human: true }));
  const CH = { WHATSAPP: "WhatsApp", EMAIL: "email", COPY: "tin (sao chép)" } as const;
  d.messageLogs
    .filter((m) => (b ? m.bookingId === b.id : !!r && m.requestId === r.id && !m.bookingId))
    .forEach((m) => {
      const t = d.messageTemplates.find((x) => x.id === m.templateId);
      evs.push({
        at: m.createdAt, kind: "followup", who: m.userId,
        title: (
          <>
            Gửi {CH[m.channel]} cho khách{t && <>: <b>{t.name}</b></>}
            {m.emailTo && <> · tới {m.emailTo}</>}
            {m.emailStatus === "LOGGED" && <span className="text-muted-foreground"> (chế độ thử — không gửi)</span>}
          </>
        ),
        body: (
          <details className="text-xs">
            <summary className="cursor-pointer truncate">{m.body.split("\n").find((l) => l.trim()) ?? ""}</summary>
            <p className="mt-1 whitespace-pre-wrap">{m.body}</p>
          </details>
        ),
      });
    });
  notes.forEach((n) => evs.push({ at: n.createdAt, kind: "note", who: n.authorId, title: "", body: n.body, mine: n.authorId === user.id, note: true, human: true }));
  audit.forEach((a) => {
    const t = auditText(a, booking?.currency, user.role !== "MARKETING");
    if (t) evs.push({ at: a.createdAt, kind: a.entity === "payment" || a.entity === "payment_due" || a.action.startsWith("invoice.") ? "payment" : a.entity === "ops_service" ? "ops" : "system", who: a.userId, title: t });
  });
  evs.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
  const notesEv = evs.filter((e) => e.human);
  const logEv = groupLog(evs.filter((e) => !e.human));
  const counts = logEv.reduce<Record<string, number>>((m, e) => ((m[e.kind] = (m[e.kind] ?? 0) + 1), m), {});
  const target = b ? { bookingId: b.id } : { requestId: r!.id };
  let lastDay = "";

  return (
    <Card id="activity" className={cn("gap-3", sticky && "xl:sticky xl:top-30", className)}>
      <CardContent className="space-y-3">
        <ActivityTabs
          noteCount={notesEv.length}
          logCount={logEv.length}
          head={
            <div className="flex items-center gap-2">
              <h2 className="flex items-center gap-1.5 font-semibold">Hoạt động<InfoTip><Lock className="size-3" /> Ghi chú: chữ người viết (ghi chú nội bộ, nhật ký điều hành, nội dung follow-up) — không sửa, không xoá được. Nhật ký: thay đổi hệ thống tự ghi; thay đổi liền nhau của cùng người trong 30 phút gộp 1 dòng.</InfoTip></h2>
              {b && r && <Link href={leadUrl(r)} className="text-xs text-primary hover:underline">Trước khi chốt <ArrowRight className="inline size-3" /></Link>}
            </div>
          }
          notes={
            <div className="space-y-3">
              <NoteComposer target={target} mentionables={mentionables} />
              {notesEv.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">Chưa có ghi chú</p> : (
                <ol className="max-h-[70vh] space-y-3 overflow-y-auto pr-1">
                  {notesEv.map((e, i) => <Event key={i} e={e} users={users} />)}
                </ol>
              )}
            </div>
          }
          log={
            <ActivityFilter counts={counts} total={logEv.length}>
              <ol className="max-h-[70vh] space-y-3 overflow-y-auto pr-1">
                {logEv.map((e, i) => {
                  const dk = e.at.endsWith("T00:00:00.000Z") ? e.at.slice(0, 10) : todayISO(new Date(e.at)); // ngày theo giờ Việt Nam
                  const head = dk !== lastDay ? fmtDate(dk) : null;
                  lastDay = dk;
                  return (
                    <li key={i} data-kind={e.kind} className="space-y-1">
                      {head && <div className="pt-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{head}</div>}
                      <LogRow e={e} users={users} />
                    </li>
                  );
                })}
              </ol>
            </ActivityFilter>
          }
        />
      </CardContent>
    </Card>
  );

  function LogRow({ e, users }: { e: Ev; users: Map<string, User> }) {
    const u = e.who ? users.get(e.who) : undefined;
    const when = e.at.endsWith("T00:00:00.000Z") ? fmtDate(e.at.slice(0, 10)) : timeFmt.format(new Date(e.at));
    return (
      <div className="flex gap-2 text-sm">
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", { followup: "bg-amber-500", payment: "bg-emerald-500", ops: "bg-sky-500", system: "bg-muted-foreground/50", note: "bg-primary" }[e.kind])} />
        <div className="min-w-0">
          <div>{e.title}</div>
          {e.body && <div className="text-muted-foreground">{e.body}</div>}
          {e.more && e.more.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-primary">+ {e.more.length} thay đổi khác</summary>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">{e.more.map((m, k) => <li key={k}>{m.title}</li>)}</ul>
            </details>
          )}
          <div className="text-xs text-muted-foreground">{when}{u && <> · {u.name}</>}</div>
        </div>
      </div>
    );
  }

  function Event({ e, users }: { e: Ev; users: Map<string, User> }) {
    const u = e.who ? users.get(e.who) : undefined;
    const when = e.at.endsWith("T00:00:00.000Z") ? fmtDate(e.at.slice(0, 10)) : timeFmt.format(new Date(e.at));
    if (e.note) {
      return (
        <li data-kind={e.kind} className={cn("flex gap-2", e.mine && "flex-row-reverse")}>
          <Avatar name={u?.name} mine={e.mine} />
          <div className={cn("max-w-[85%] space-y-0.5", e.mine && "text-right")}>
            <div className="text-xs text-muted-foreground"><span className="font-medium text-foreground">{u?.name}</span> {u && ROLE_LABEL[u.role]} · {when}</div>
            <div className={cn("inline-block rounded-2xl px-3 py-2 text-left text-sm whitespace-pre-wrap break-words", e.mine ? "rounded-tr-sm bg-primary/10" : "rounded-tl-sm border bg-card")}><NoteBody body={typeof e.body === "string" ? e.body : ""} people={people} meId={user.id} /></div>
          </div>
        </li>
      );
    }
    return (
      <li data-kind={e.kind} className="flex gap-2 text-sm">
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", { followup: "bg-amber-500", payment: "bg-emerald-500", ops: "bg-sky-500", system: "bg-muted-foreground/50", note: "bg-primary" }[e.kind])} />
        <div className="min-w-0">
          <div>{e.title}</div>
          {e.body && <div className="text-muted-foreground">{e.body}</div>}
          <div className="text-xs text-muted-foreground">{when}{u && <> · {u.name}</>}</div>
        </div>
      </li>
    );
  }
}

/** Gộp các dòng nhật ký liền nhau của cùng người, cùng loại, cách nhau ≤ 30 phút (danh sách đã xếp mới → cũ) */
function groupLog<T extends { at: string; kind: string; who?: string; more?: T[] }>(list: T[]): T[] {
  const out: T[] = [];
  const dateOnly = (x: string) => x.endsWith("T00:00:00.000Z");
  for (const e of list) {
    const g = out[out.length - 1];
    if (g && g.who && g.who === e.who && g.kind === e.kind && !dateOnly(e.at) && !dateOnly(g.at)) {
      const first = g.more?.length ? g.more[g.more.length - 1].at : g.at;
      if (new Date(first).getTime() - new Date(e.at).getTime() <= 30 * 60 * 1000) {
        g.more = [...(g.more ?? []), e];
        continue;
      }
    }
    out.push({ ...e });
  }
  return out;
}

function auditText(a: AuditEntry, bookingCurrency?: "VND" | "USD", showPrice = true): React.ReactNode | null {
  const dt = a.detail ?? {};
  switch (`${a.entity}.${a.action}`) {
    case "request.status": return <>Trạng thái: {REQUEST_STATUS_LABEL[dt.from as keyof typeof REQUEST_STATUS_LABEL] ?? String(dt.from)} → <b>{REQUEST_STATUS_LABEL[dt.to as keyof typeof REQUEST_STATUS_LABEL] ?? String(dt.to)}</b></>;
    case "request.create": return dt.direct ? "Tạo request khi tạo booking trực tiếp (không qua request)" : dt.fromChat ? "Tạo request từ hội thoại Pancake" : null;
    case "request.chat.link": return <>Gắn chat Pancake: <b>{String(dt.name ?? "khách")}</b> ({String(dt.channel ?? "")}){dt.from ? <> — chuyển từ {String(dt.from)}</> : null}{dt.imported != null ? <> — tải {String(dt.imported)} tin từ Pancake</> : null}</>;
    case "request.chat.unlink": return <>Gỡ chat Pancake: <b>{String(dt.name ?? "khách")}</b> ({String(dt.channel ?? "")}){dt.to ? <> — chuyển sang {String(dt.to)}</> : null}</>;
    case "request.create_from_chat": return "Tạo request từ hội thoại Pancake";
    case "request.update": return dt.code ? <>Đổi code: {(dt.code as string[])[0] ?? "—"} → <b>{(dt.code as string[])[1] ?? "—"}</b></> : "Cập nhật thông tin request";
    case "request.quote.create": return <>Tạo báo giá RV{String(dt.revision)}{dt.from ? <> (chép từ RV{String(dt.from)})</> : dt.other ? <> (chép từ báo giá của khách khác)</> : null}</>;
    case "request.quote.rename": return <>Đổi tên RV{String(dt.revision)}: <b>{(dt.name as (string | null)[])[1] ?? "—"}</b></>;
    case "request.quote.send": return <>Gửi báo giá <b>RV{String(dt.revision)}</b>{showPrice && <>: {money(Number(dt.pricePerPax))}đ / USD {String(dt.pricePerPaxUsd)} mỗi khách</>}</>;
    case "request.quote.chosen": return <>Đánh dấu <b>RV{String(dt.revision)}</b> khách chốt{dt.from ? <> (thay RV{String(dt.from)})</> : null}</>;
    case "request.quote.unchosen": return <>Bỏ chốt RV{String(dt.revision)}</>;
    case "request.quote.decline": return <>Đánh dấu không dùng RV{String(dt.revision)}</>;
    case "request.quote.delete": return <>Xoá bản nháp RV{String(dt.revision)}</>;
    case "request.quote.share": return <>Tạo link chương trình RV{String(dt.revision)} cho khách</>;
    case "request.quote.unshare": return <>Tắt link chương trình RV{String(dt.revision)}</>;
    case "request.quote.confirmed": return <>Khách <b>{String(dt.name ?? "")}</b> xác nhận chương trình RV{String(dt.revision)}{dt.note ? <>: “{String(dt.note)}”</> : null}</>;
    case "request.quote.viewed": return <>Khách mở chương trình <b>RV{String(dt.revision)}</b> lần đầu</>;
    case "booking.create": return <>Chốt booking <b>{String(dt.code ?? "")}</b>{dt.fromQuote ? <> từ báo giá RV{String(dt.fromQuote)}{dt.manual ? " (giá tay)" : " (tự tạo dòng Phiếu điều tour)"}</> : null}</>;
    case "booking.status": return <>Booking: {BOOKING_STATUS_LABEL[dt.from as keyof typeof BOOKING_STATUS_LABEL]} → <b>{BOOKING_STATUS_LABEL[dt.to as keyof typeof BOOKING_STATUS_LABEL]}</b>{dt.auto ? " (tự động)" : ""}</>;
    case "booking.update": {
      const keys = Object.keys(dt);
      return keys.length ? <>Sửa booking: {keys.join(", ")}</> : null;
    }
    case "booking.price.from_quote":
    case "booking.price.keep": {
      const sum = (x: unknown) => { const o = (x ?? {}) as Record<string, number>; return (o.landTourVN ?? 0) + (o.landTourIntl ?? 0) + (o.airfare ?? 0); };
      const before = sum(dt.before);
      // Số theo tiền tệ booking lúc ghi (dt.currency, từ db/0150); nhật ký cũ = VND
      const cur = (dt.currency as "VND" | "USD" | undefined) ?? (dt.before ? "VND" : bookingCurrency);
      return a.action === "price.from_quote"
        ? <>Cập nhật giá bán theo RV{String(dt.revision)}: {moneyCur(before, cur)} → <b>{moneyCur(sum(dt.after), cur)}</b></>
        : <>Giữ giá bán <b>{moneyCur(before, cur)}</b> (RV{String(dt.revision)}: {moneyCur(Number(dt.quoteTotal), cur)})</>;
    }
    case "booking.send_to_ops": return "Gửi điều hành (khoá code & giá)";
    case "booking.ops_completed": return <><b>Hoàn tất tour</b></>;
    case "booking.ops_reopened": return <>Mở lại phiếu điều tour: {String(dt.reason ?? "")}</>;
    case "booking.invoice.create": return <>Tạo invoice <b className="font-mono">{String(dt.invoiceNo)}</b></>;
    case "booking.invoice.sent": return <>Gửi khách {dt.mode === "RECEIPT" ? "receipt" : "invoice"} <b className="font-mono">{String(dt.invoiceNo)}</b>{dt.n ? ` (v${String(dt.n)})` : ""}</>;
    case "booking.invoice.void": return <>Huỷ invoice <span className="font-mono">{String(dt.invoiceNo)}</span></>;
    case "booking.invoice.restore": return <>Khôi phục invoice <span className="font-mono">{String(dt.invoiceNo)}</span></>;
    case "booking.invoice.delete": return <>Xoá invoice nháp <span className="font-mono">{String(dt.invoiceNo)}</span></>;
    case "payment.delete": return "Xoá một khoản thanh toán";
    case "ops_service.create": return <>Thêm dịch vụ: {String(dt.description)} ({money(Number(dt.amount))})</>;
    case "ops_service.update": return <>Sửa dịch vụ: {String(dt.description)} ({money(Number(dt.amount))})</>;
    case "ops_service.delete": return "Xoá một dịch vụ điều hành";
    default: return null;
  }
}

function Avatar({ name, mine }: { name?: string; mine?: boolean }) {
  const ini = (name ?? "?").replace(/\(.*\)/, "").trim().split(/\s+/).slice(-2).map((w) => w[0]).join("").toUpperCase();
  return <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold", mine ? "bg-primary text-primary-foreground" : "bg-secondary")}>{ini}</span>;
}

