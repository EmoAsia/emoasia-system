import { cache } from "react";
import Link from "next/link";
import { ArrowRight, Lock } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { NoteComposer } from "@/components/internal-notes-client";
import { NoteBody } from "@/components/note-body";
import { Card, CardContent } from "@/components/ui/card";
import { auditFor, db, type AuditEntry } from "@/lib/data/repo";
import { fmtDate, todayISO, vnDay, fmtDateTime } from "@/lib/domain/dates";
import { DOCUMENT_KIND_LABEL, PAYMENT_KIND_LABEL, REQUEST_STATUS_LABEL, ROLE_LABEL } from "@/lib/domain/labels";
import { CANCEL_REASON_LABEL } from "@/lib/domain/booking-state";
import { lostText } from "@/lib/domain/lost";
import type { Booking, CancelReason, Lead, User } from "@/lib/domain/types";
import { money, moneyCur } from "@/lib/format";
import { canSeeBooking, canSeeTrip } from "@/lib/rbac";
import { bookingUrl, leadUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { ActivityFilter, ActivityTabs, type ActivityKind } from "./trip-client";

/** Hiện 2 nơi trên cùng trang → chỉ đọc nhật ký 1 lần */
const auditOf = cache((requestId: string, bookingId: string) => auditFor([requestId, bookingId]));

/**
 * Internal notes + Activity log của 1 chuyến đi. Tách theo giai đoạn:
 * - hồ sơ request (`b` trống): trước khi chốt (+ báo giá cũ); `bk` = booking đã chốt (nếu có) để ghi mốc chốt
 * - booking (`b`): từ lúc chốt; booking cũ không có request thì `r` trống.
 * Hiện 2 nơi ở mọi tab của booking / request, cùng một nội dung: `place="page"` cuối trang (hết danh sách, không cuộn riêng)
 * và `place="panel"` trong panel phải (danh sách cuộn riêng để không đẩy các phần dưới).
 */
export async function TripActivity({ user, r, b, bk, hideFollowUps, place }: {
  user: User;
  r?: Lead;
  /** Booking đang xem (trang booking) */
  b?: Booking;
  /** Booking đã chốt của request (trang request) */
  bk?: Booking;
  /** Tab Follow-up đã có thẻ lịch sử riêng → không lặp lại */
  hideFollowUps?: boolean;
  place: "page" | "panel";
}) {
  const d = await db();
  const users = new Map(d.users.map((u) => [u.id, u]));
  const booking = b ?? bk;
  const fus = r ? d.followUps.filter((f) => f.requestId === r.id) : [];
  const docs = b ? d.documents.filter((x) => x.bookingId === b.id) : r ? d.documents.filter((x) => x.requestId === r.id && !x.bookingId) : [];
  const payments = b ? d.payments.filter((p) => p.bookingId === b.id) : [];
  const notes = b ? d.internalNotes.filter((n) => n.bookingId === b.id) : r ? d.internalNotes.filter((n) => n.requestId === r.id && !n.bookingId) : [];
  // Mốc chốt: lúc tạo booking (audit) — báo giá tạo / gửi sau mốc này thuộc nhật ký booking
  const allAudit = await auditOf(r?.id ?? "", booking?.id ?? "");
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

  // human: chữ người viết (ghi chú, Operation notes, nội dung follow-up) → tab Internal notes; còn lại, gồm việc điều hành app tự ghi → tab Activity log
  type Ev = { at: string; kind: ActivityKind; who?: string; /** Khách nhắn từ link chương trình */ guest?: boolean; title: React.ReactNode; body?: React.ReactNode; mine?: boolean; note?: boolean; human?: boolean; more?: Ev[] };
  const evs: Ev[] = [];
  const day = (s: string) => `${s}T00:00:00.000Z`;
  if (!b && r) {
    evs.push({ at: day(r.receivedAt), kind: "system", title: <>Nhận request{r.source && <> từ <b>{r.source}</b></>}</> });
    if (!hideFollowUps) {
      if (r.quoteSentAt) evs.push({ at: day(r.quoteSentAt), kind: "followup", title: "Gửi báo giá cho khách" });
      fus.forEach((f, i) => evs.push({ at: day(f.date), kind: "followup", who: f.byId, title: <>Follow-up lần {i + 1}{f.noReply && " · không trả lời"}</>, body: f.feedback, human: !!f.feedback }));
    }
    if (bk && closedMark) evs.push({ at: closedMark, kind: "system", title: <>{bk.holdUntil ? "Giữ chỗ bằng booking" : "Chốt thành booking"} {canSeeBooking(user, bk) ? <Link href={bookingUrl(bk)} className="font-medium text-primary hover:underline">{bk.bookingNo}</Link> : <b className="font-medium">{bk.bookingNo}</b>} — nhật ký tiếp theo ở booking</> });
  }
  docs.forEach((x) => evs.push({ at: day(x.createdAt), kind: "system", title: <>Thêm {DOCUMENT_KIND_LABEL[x.kind]} {x.label}</> }));
  payments.forEach((p) =>
    evs.push({ at: day(p.date), kind: "payment", title: <>{PAYMENT_KIND_LABEL[p.kind]}: <b>{money(p.amount)}đ</b>{p.currency === "USD" && <> ({p.originalAmount} USD)</>}{p.method && <> · {p.method}</>}</> }),
  );
  const opsLogs = b ? d.opsLogs.filter((l) => l.bookingId === b.id) : [];
  opsLogs.forEach((l) => evs.push({ at: l.createdAt && vnDay(l.createdAt) === l.date ? l.createdAt : day(l.date), kind: "ops", who: l.byId, ...(l.manual ? { title: "Operation note", body: l.content, human: true } : { title: l.content }) }));
  /** Việc đã có dòng nhật ký điều hành kể đủ hơn (cùng người, cùng lúc) → không ghi thêm dòng thứ hai */
  const told = (a: AuditEntry) => a.entity === "booking" && ALSO_OPS_LOG.has(a.action) && opsLogs.some((l) => !l.manual && l.byId === a.userId && !!l.createdAt && Math.abs(Date.parse(l.createdAt) - Date.parse(a.createdAt)) < 5000);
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
  notes.forEach((n) => evs.push({ at: n.createdAt, kind: "note", who: n.authorId, title: "", body: n.body, mine: n.authorId === user.id, guest: !n.authorId, note: true, human: true }));
  audit.forEach((a) => {
    if (told(a)) return;
    const t = auditText(a, { currency: booking?.currency, showPrice: user.role !== "MARKETING", users });
    if (t) evs.push({ at: a.createdAt, kind: a.entity === "payment" || a.entity === "payment_due" || a.action.startsWith("invoice.") ? "payment" : a.entity === "ops_service" ? "ops" : "system", who: a.userId, title: t });
  });
  evs.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
  const notesEv = evs.filter((e) => e.human);
  const logEv = groupLog(evs.filter((e) => !e.human));
  const counts = logEv.reduce<Record<string, number>>((m, e) => ((m[e.kind] = (m[e.kind] ?? 0) + 1), m), {});
  const target = b ? { bookingId: b.id } : { requestId: r!.id };
  let lastDay = "";
  const listCls = cn("space-y-3", place === "panel" && "max-h-96 overflow-y-auto pr-1");

  return (
    <Card id={place === "page" ? "activity" : undefined} className={cn("gap-3 print:hidden", place === "page" && "scroll-mt-28 overflow-visible py-3")}>
      <CardContent>
        <ActivityTabs
          noteCount={notesEv.length}
          logCount={logEv.length}
          extra={
            <>
              <InfoTip><Lock className="size-3" /> Chỉ nhân viên thấy. Internal notes: chữ người viết (ghi chú nội bộ, Operation notes, nội dung follow-up) — không sửa, không xoá được. Activity log: thay đổi hệ thống tự ghi; thay đổi liền nhau của cùng người trong 30 phút gộp 1 dòng.</InfoTip>
              {b && r && <Link href={leadUrl(r)} className="text-xs text-primary hover:underline">Trước khi chốt <ArrowRight className="inline size-3" /></Link>}
            </>
          }
          notes={
            <div className={cn("space-y-4", place === "page" && "max-w-4xl")}>
              <NoteComposer target={target} mentionables={mentionables} />
              {notesEv.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">Chưa có ghi chú</p> : (
                <ol className={listCls}>
                  {notesEv.map((e, i) => <Event key={i} e={e} users={users} />)}
                </ol>
              )}
            </div>
          }
          log={
            <ActivityFilter counts={counts}>
              <ol className={cn(listCls, place === "page" && "max-w-4xl")}>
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
    const when = e.at.endsWith("T00:00:00.000Z") ? fmtDate(e.at.slice(0, 10)) : fmtDateTime(e.at);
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
    const when = e.at.endsWith("T00:00:00.000Z") ? fmtDate(e.at.slice(0, 10)) : fmtDateTime(e.at);
    // Mọi chữ người viết cùng một kiểu; nền vàng để không nhầm với tin gửi khách
    return (
      <li data-kind={e.kind} className="flex gap-2.5 text-sm">
        <Avatar name={e.guest ? "Khách" : u?.name} mine={e.mine} />
        <div className="min-w-0 flex-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
          <div className="text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">{e.guest ? "Khách" : u?.name ?? "—"}</span>{u && ` ${ROLE_LABEL[u.role]}`} · {when}{!e.note && <> · {e.title}</>}
          </div>
          <div className="break-words whitespace-pre-wrap">{e.note && typeof e.body === "string" ? <NoteBody body={e.body} people={people} meId={user.id} /> : e.body}</div>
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

/** Thao tác trên booking ghi cả audit lẫn nhật ký điều hành */
const ALSO_OPS_LOG = new Set(["update", "send_to_ops", "ops_completed", "ops_reopened", "cancel", "restore"]);

/** Ô của request / booking trong nhật ký "Sửa: …" */
const FIELD_LABEL: Record<string, string> = {
  customerName: "Tên khách", code: "Code", phone: "SĐT", email: "Email", nationality: "Quốc tịch", source: "Nguồn", channel: "Kênh bán", partnerId: "Đối tác", adId: "Ads ID", receivedAt: "Ngày nhận",
  travelStart: "Ngày đến", travelDateText: "Khoảng thời gian", days: "Số ngày", pax: "Số khách", paxMax: "Số khách nhiều nhất", refPackage: "Ref package", tourProductId: "Tour mẫu", customerNotes: "Notes của khách",
  salesId: "Sales", supportSalesId: "Sales hỗ trợ", startDate: "Ngày đến", endDate: "Ngày về", closedAt: "Ngày chốt", adults: "Người lớn", children: "Trẻ em",
  landTourVN: "Land tour VN", landTourIntl: "Land tour nước ngoài", airfare: "Vé máy bay", currency: "Tiền tệ", fxRate: "Tỷ giá", note: "Hành trình", dietary: "Ăn uống", otherNotes: "Lưu ý",
};
/** Không hiện giá trị: SĐT / email của khách, chữ dài */
const NAME_ONLY = new Set(["phone", "email", "customerNotes", "note", "dietary", "otherNotes"]);
const isPair = (v: unknown): v is [unknown, unknown] => Array.isArray(v) && v.length === 2;

/** "Sửa: Ngày đến 10/05/2027 → 12/05/2027, Số khách 2 → 4" từ nhật ký { ô: [cũ, mới] }; ô không có tên thì bỏ */
function diffText(what: string, dt: Record<string, unknown>, users: Map<string, User>, showPrice: boolean): React.ReactNode | null {
  const val = (k: string, v: unknown) =>
    v === null || v === undefined || v === "" ? "trống"
    : /salesId$/i.test(k) ? users.get(String(v))?.name ?? "?"
    : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? fmtDate(String(v))
    : typeof v === "number" ? money(v) : String(v);
  const isId = (v: unknown) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
  const hidden = (k: string, v: [unknown, unknown]) => NAME_ONLY.has(k) || (!/salesId$/i.test(k) && v.some(isId)) || (!showPrice && ["landTourVN", "landTourIntl", "airfare", "fxRate"].includes(k));
  const parts = Object.entries(dt).filter(([k]) => FIELD_LABEL[k]).map(([k, v]) => (isPair(v) && !hidden(k, v) ? <>{FIELD_LABEL[k]} {val(k, v[0])} → <b>{val(k, v[1])}</b></> : <>{FIELD_LABEL[k]}</>));
  return parts.length ? <>{what}: {parts.map((x, i) => <span key={i}>{i > 0 && ", "}{x}</span>)}</> : null;
}

function auditText(a: AuditEntry, { currency: bookingCurrency, showPrice, users }: { currency?: "VND" | "USD"; showPrice: boolean; users: Map<string, User> }): React.ReactNode | null {
  const dt = a.detail ?? {};
  const statusName = (x: unknown) => REQUEST_STATUS_LABEL[x as keyof typeof REQUEST_STATUS_LABEL] ?? String(x);
  switch (`${a.entity}.${a.action}`) {
    case "request.status": {
      const before = (dt.before ?? {}) as { lostCode?: string; lostReason?: string }, after = (dt.after ?? {}) as typeof before;
      const why = lostText(dt.to === "LOST" ? after : before);
      return <>{dt.from === "LOST" && dt.to !== "LOST" ? "Mở lại" : "Trạng thái"}: {statusName(dt.from)}{dt.from === "LOST" && why && ` (${why})`} → <b>{statusName(dt.to)}</b>{dt.to === "LOST" && why && `: ${why}`}{dt.auto ? " (tự động)" : ""}</>;
    }
    case "request.reschedule": {
      const d = (x: unknown) => { const v = (x as { nextFollowUpAt?: string } | undefined)?.nextFollowUpAt; return v ? fmtDate(v) : "chưa hẹn"; };
      return <>Dời hẹn follow-up: {d(dt.before)} → <b>{d(dt.after)}</b>{dt.via === "hold" ? " (theo hạn giữ chỗ)" : dt.auto ? " (tự động)" : ""}</>;
    }
    case "request.undo": return <>Hoàn tác: {dt.from === dt.to ? "về như trước" : <>{statusName(dt.from)} → <b>{statusName(dt.to)}</b></>}</>;
    case "request.change_customer": return <>Đổi khách: {String((dt.from as { name?: string } | undefined)?.name ?? "chưa có")} → <b>{String((dt.to as { name?: string } | undefined)?.name ?? "")}</b></>;
    case "request.link_booking": return <>Nối với booking <b>{String(dt.code ?? "")}</b></>;
    case "request.create": return dt.direct ? "Tạo request khi tạo booking trực tiếp (không qua request)" : dt.fromChat ? "Tạo request từ hội thoại Pancake" : null;
    case "request.chat.link": return <>Gắn chat Pancake: <b>{String(dt.name ?? "khách")}</b> ({String(dt.channel ?? "")}){dt.from ? <> — chuyển từ {String(dt.from)}</> : null}{dt.imported != null ? <> — tải {String(dt.imported)} tin từ Pancake</> : null}</>;
    case "request.chat.unlink": return <>Gỡ chat Pancake: <b>{String(dt.name ?? "khách")}</b> ({String(dt.channel ?? "")}){dt.to ? <> — chuyển sang {String(dt.to)}</> : null}</>;
    case "request.create_from_chat": return "Tạo request từ hội thoại Pancake";
    case "request.update": {
      const rest = Object.keys(dt).filter((k) => FIELD_LABEL[k] && k !== "salesId" && !(k === "code" && isPair(dt.salesId)));
      if (isPair(dt.salesId) && !rest.length) return <>Chuyển sales: {users.get(String(dt.salesId[0]))?.name ?? "chưa chia"} → <b>{users.get(String(dt.salesId[1]))?.name ?? "chưa chia"}</b></>;
      return diffText("Sửa", dt, users, showPrice) ?? "Cập nhật thông tin request";
    }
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
    case "booking.create": return <>{dt.holdUntil ? <>Tạo booking giữ chỗ tới <b>{fmtDate(String(dt.holdUntil))}</b></> : "Chốt booking"} <b>{String(dt.code ?? "")}</b>{dt.fromQuote ? <> từ báo giá RV{String(dt.fromQuote)}{dt.manual ? " (giá tay)" : " (tự tạo dòng Phiếu điều tour)"}</> : null}</>;
    case "booking.cancel":
    case "booking.cancel_update":
      return <><b>{a.action === "cancel" ? "Huỷ booking" : "Sửa thông tin huỷ"}</b>: {CANCEL_REASON_LABEL[dt.reason as CancelReason] ?? ""}{dt.note ? ` — ${String(dt.note)}` : ""} · phí huỷ {moneyCur(Number(dt.fee) || 0, dt.currency as "VND" | "USD")}</>;
    case "booking.restore": return <><b>Khôi phục booking</b>{Number(dt.rebook) > 0 && <> · {String(dt.rebook)} dịch vụ phải đặt lại</>}</>;
    case "booking.hold_close": return <><b>Chốt booking</b> đang giữ chỗ{dt.paid ? " (khách đã trả tiền)" : ""} · ngày chốt {fmtDate(String(dt.closedAt))}</>;
    case "booking.hold_reopen": return <><b>Trở lại giữ chỗ</b> tới {fmtDate(String(dt.holdUntil))} (khoản tiền khách bị huỷ)</>;
    case "booking.hold_extend": return <>Đổi hạn giữ chỗ: {fmtDate(String(dt.from))} → <b>{fmtDate(String(dt.to))}</b></>;
    case "booking.update": return diffText("Sửa booking", dt, users, showPrice);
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
    case "booking.send_to_ops": return "Gửi điều hành (khoá code)";
    case "booking.ops_completed": return <><b>Hoàn tất tour</b></>;
    case "booking.settled": return <><b>{dt.again ? "Quyết toán lại" : "Quyết toán"}</b> tour</>;
    case "booking.unsettled": return "Bỏ quyết toán";
    case "booking.ops_reopened": return <>Mở lại phiếu điều tour: {String(dt.reason ?? "")}</>;
    case "booking.invoice.create": return <>Tạo invoice <b className="font-mono">{String(dt.invoiceNo)}</b></>;
    case "booking.invoice.sent": return <>Gửi khách {dt.mode === "RECEIPT" ? "receipt" : "invoice"} <b className="font-mono">{String(dt.invoiceNo)}</b>{dt.n ? ` (v${String(dt.n)})` : ""}</>;
    case "booking.invoice.void": return <>Huỷ invoice <span className="font-mono">{String(dt.invoiceNo)}</span></>;
    case "booking.invoice.restore": return <>Khôi phục invoice <span className="font-mono">{String(dt.invoiceNo)}</span></>;
    case "booking.invoice.drop_fee": return <>Bỏ phí thanh toán {moneyCur(Number(dt.amount ?? 0), dt.currency === "USD" ? "USD" : "VND")} khỏi invoice <span className="font-mono">{String(dt.invoiceNo)}</span></>;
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

