"use client";

import { ChannelFields, PartnerSellField, useChannel } from "@/components/channel-fields";
import type { Partner } from "@/lib/domain/channel";
import { ClosedAtField } from "@/components/closed-at-field";
import { cn } from "@/lib/utils";
import { MoneyInput } from "@/components/money-input";
import { TourPackageField, type TourOption } from "../tour-package-field";
import { NationalitySelect } from "@/components/nationality-select";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ArrowRightLeft, Pencil, UserRoundPen } from "lucide-react";
import { addDocument, assignRequestSales, changeRequestCustomer, convertToBooking, setRequestStatus, updateRequest } from "@/app/actions/requests";
import { CustomerPicker, type CustomerPick } from "@/components/customer-picker";
import { BookingDatesFields, TravelDatesFields } from "@/components/travel-dates-fields";
import { ActionDialog } from "@/components/action-dialog";
import { GuestFields, useGuests } from "@/components/guest-fields";
import { partyText, type Ages } from "@/lib/domain/guests";
import { LostReasonFields, useLostReason } from "@/components/lost-reason";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { isUndatedCode } from "@/lib/domain/code";
import { addDays, fmtDate } from "@/lib/domain/dates";
import { pricesInBooking, sellingPriceRaw } from "@/lib/domain/finance/price";
import { paxText } from "@/lib/domain/pax-range";
import { stateAfter } from "@/lib/domain/request-list";
import { TourCodeField, isSuggestedCode, useTourCode, type CodeSales } from "@/components/tour-code-field";
import { DOCUMENT_KIND_LABEL, REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { DOCUMENT_KINDS, type BookingCurrency, type Lead, type RequestStatus } from "@/lib/domain/types";
import { money, moneyCur } from "@/lib/format";
import { BookingCurrencyFields, usePriceConvert } from "@/components/booking-currency-fields";
import { useRun } from "@/components/use-run";
import type { QuoteForBooking } from "@/lib/quote-booking";

/** Đổi trạng thái: các bước còn mở kèm ngày hẹn follow-up, Không chốt kèm lý do. Request đã Không chốt → mở lại */
export function StatusDialog({ r, today, trigger }: { r: Pick<Lead, "id" | "status" | "quoteSentAt" | "nextFollowUpAt" | "lostCode" | "lostReason">; today: string; trigger: React.ReactNode }) {
  const closed = r.status === "LOST";
  return (
    <ActionDialog trigger={trigger} title={closed ? "Mở lại request" : "Trạng thái"} submitLabel={closed ? "Mở lại" : "Lưu"} action={setRequestStatus.bind(null, r.id)}>
      {(e) => <StatusFields r={r} today={today} e={e} />}
    </ActionDialog>
  );
}

function StatusFields({ r, today, e }: { r: Parameters<typeof StatusDialog>[0]["r"]; today: string; e: Record<string, string> }) {
  const [s, setS] = useState<RequestStatus>(r.status !== "LOST" ? r.status : r.quoteSentAt ? "FOLLOW_UP" : "CONTACTED");
  const [date, setDate] = useState<string | null>(null);
  const lost = useLostReason();
  // Điền sẵn đúng ngày server sẽ hẹn khi để nguyên
  const planned = stateAfter(
    { status: r.status, quoteSentAt: r.quoteSentAt ?? null, nextFollowUpAt: r.nextFollowUpAt ?? null, lostCode: r.lostCode ?? null, lostReason: r.lostReason ?? null, lostAt: null },
    s, {}, today,
  ).nextFollowUpAt;
  return (
    <>
      <Field label="Trạng thái" htmlFor="status" error={e.status} info="Tự chuyển: gửi báo giá trong app → Đã gửi báo giá; ghi follow-up → Đã liên hệ, hoặc Đang follow up khi đã báo giá; tạo booking → Đã chốt (giữ chỗ thì đợi khách cọc hoặc bấm Chốt). Chỉ chọn tay khi làm ngoài app (vd. báo giá gửi qua Sheet).">
        <NativeSelect id="status" name="status" value={s} onChange={(ev) => setS(ev.target.value as RequestStatus)}>
          {(["NEW", "CONTACTED", "QUOTED", "FOLLOW_UP", ...(r.status === "LOST" ? [] : ["LOST" as const])] as const).map((x) => (
            <option key={x} value={x}>{REQUEST_STATUS_LABEL[x]}</option>
          ))}
        </NativeSelect>
      </Field>
      {s === "LOST" ? (
        <LostReasonFields {...lost} errors={e} />
      ) : (
        <Field label="Hẹn follow-up" htmlFor="nextFollowUpAt" error={e.nextFollowUpAt}>
          <Input id="nextFollowUpAt" name="nextFollowUpAt" type="date" value={date ?? planned ?? ""} onChange={(ev) => setDate(ev.target.value)} className="w-44" />
        </Field>
      )}
    </>
  );
}

type SalesWithTag = { id: string; name: string } & CodeSales;

export function EditRequestDialog({
  r,
  canAssign,
  sales,
  sources,
  partners,
  tours,
}: {
  r: Lead;
  canAssign: boolean;
  /** Danh sách sales (kèm tag để gợi ý code) */
  sales: SalesWithTag[];
  sources: string[];
  /** Đại lý chọn được khi kênh B2B */
  partners: Partner[];
  /** Tour / chương trình mẫu (khi bật báo giá) */
  tours?: TourOption[];
}) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><Pencil /> Sửa</Button>}
      title="Sửa request"
      action={updateRequest.bind(null, r.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => <EditRequestFields e={e} r={r} canAssign={canAssign} sales={sales} sources={sources} partners={partners} tours={tours} />}
    </ActionDialog>
  );
}

/** Ô nhập của form sửa request: code tour chạy theo tên / sales / ngày đến nếu code hiện tại chưa sửa tay */
function EditRequestFields({ e, r, canAssign, sales, sources, partners, tours }: { partners: Partner[]; e: Record<string, string | undefined>; r: Lead; canAssign: boolean; sales: SalesWithTag[]; sources: string[]; tours?: TourOption[] }) {
  const [name, setName] = useState(r.customerName);
  const [salesId, setSalesId] = useState(r.salesId ?? "");
  const [start, setStart] = useState(r.travelStart ?? "");
  const [pax, setPax] = useState(paxText(r));
  const [days, setDays] = useState(r.days ? String(r.days) : "");
  const [source, setSource] = useState(r.source ?? "");
  const ch = useChannel(r);
  const s = sales.find((x) => x.id === salesId);
  // Code đang có giữ nguyên (đổi ô khác chỉ hiện gợi ý + nút "Theo gợi ý"); request chưa có code thì chạy theo các ô
  const code = useTourCode({ name, sales: s, start }, r.code);
  const wasAuto = isSuggestedCode(r.code, { name: r.customerName, sales: sales.find((x) => x.id === r.salesId), start: r.travelStart, days: r.days, pax: r.pax });
  // Chuyển sales mà code chưa ai sửa tay → code chạy theo tag của sales mới
  const pickSales = (id: string) => {
    setSalesId(id);
    if (wasAuto && code.value === r.code) code.reset();
  };
  // Giá trị lúc mở form: server chỉ ghi ô người dùng đổi, không đè lên phần người khác vừa sửa
  const [was] = useState(() => JSON.stringify({
    customerName: r.customerName, salesId: r.salesId ?? "", source: r.source ?? "", channel: r.channel ?? "B2C", partnerId: r.partnerId ?? "", adId: r.adId ?? "", phone: r.phone ?? "", email: r.email ?? "", nationality: r.nationality ?? "",
    receivedAt: r.receivedAt, pax: paxText(r), travelDateText: r.travelDateText ?? "", travelStart: r.travelStart ?? "", days: r.days ? String(r.days) : "",
    tourProductId: r.tourProductId ?? "", refPackage: r.refPackage ?? "", code: r.code ?? "", customerNotes: r.customerNotes ?? "",
  }));
  return (
        <>
          <input type="hidden" name="was" value={was} />
          <Field label="Tên khách *" htmlFor="customerName" error={e.customerName} className="sm:col-span-2">
            <Input id="customerName" name="customerName" value={name} onChange={(ev) => setName(ev.target.value)} />
          </Field>
          {canAssign && !r.bookingId ? (
            <Field label="Sales phụ trách" htmlFor="salesId" error={e.salesId}>
              <NativeSelect id="salesId" name="salesId" value={salesId} onChange={(ev) => pickSales(ev.target.value)}>
                <option value="">— Chưa chia —</option>
                {sales.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </NativeSelect>
            </Field>
          ) : (
            <input type="hidden" name="salesId" value={r.salesId ?? ""} />
          )}
          <Field label="Nguồn" htmlFor="source">
            <NativeSelect id="source" name="source" value={source} onChange={(ev) => { setSource(ev.target.value); ch.onSource(ev.target.value); }}>
              <option value="">—</option>
              {/* Nguồn đã đổi tên / bỏ khỏi danh mục: vẫn giữ, không thì lưu form sẽ xoá mất */}
              {(r.source && !sources.includes(r.source) ? [r.source, ...sources] : sources).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </NativeSelect>
          </Field>
          <ChannelFields form={ch} partners={partners} errors={e} />
          {/* Ads ID: chỉ khi nguồn là quảng cáo (hoặc đã có); ẩn ô thì giữ nguyên giá trị cũ */}
          {(/ads/i.test(source) || r.adId) && (
            <Field label="Ads ID" htmlFor="adId" error={e.adId}><Input id="adId" name="adId" defaultValue={r.adId} className="font-mono" inputMode="numeric" /></Field>
          )}
          <Field label="Phone / WhatsApp" htmlFor="phone"><Input id="phone" name="phone" defaultValue={r.phone} /></Field>
          <Field label="Email" htmlFor="email" error={e.email}><Input id="email" name="email" defaultValue={r.email} /></Field>
          <Field label="Quốc tịch" htmlFor="nationality" error={e.nationality}><NationalitySelect id="nationality" defaultValue={r.nationality} /></Field>
          <Field label="Ngày nhận" htmlFor="receivedAt"><Input id="receivedAt" name="receivedAt" type="date" defaultValue={r.receivedAt} /></Field>
          <Field label="Số khách" htmlFor="pax" error={e.pax}><Input id="pax" name="pax" value={pax} placeholder="2 hoặc 4-6" onChange={(ev) => setPax(ev.target.value)} /></Field>
          <TravelDatesFields className="sm:col-span-2" start={start} setStart={setStart} days={days} setDays={setDays} defaultText={r.travelDateText} errors={e} />
          {tours ? (
            <TourPackageField tours={tours} defaultTourId={r.tourProductId} defaultRef={r.refPackage} channel={ch.channel} days={Number(days) || undefined} error={e.tourProductId} />
          ) : (
            <Field label="Ref package" htmlFor="refPackage"><Input id="refPackage" name="refPackage" defaultValue={r.refPackage} /></Field>
          )}
          <TourCodeField code={code} error={e.code} />
          <Field label="Notes của khách" htmlFor="customerNotes" className="sm:col-span-2"><Textarea id="customerNotes" name="customerNotes" rows={2} defaultValue={r.customerNotes} /></Field>
        </>
  );
}

export function AddDocumentForm({ requestId, bookingId }: { requestId?: string; bookingId?: string }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm" className="w-full">+ Thêm link</Button>}
      title="Thêm link tài liệu"
      info="Bảng tính giá, chương trình, invoice… trên Google Drive"
      action={addDocument.bind(null, { requestId, bookingId })}
      successMessage="Đã thêm link"
    >
      {(e) => (
        <>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Loại" htmlFor="kind">
              <NativeSelect id="kind" name="kind" defaultValue="PROGRAM">
                {DOCUMENT_KINDS.map((k) => (
                  <option key={k} value={k}>{DOCUMENT_KIND_LABEL[k]}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Revision" htmlFor="label">
              <Input id="label" name="label" placeholder="RV1" />
            </Field>
          </div>
          <Field label="Link *" htmlFor="url" error={e.url}>
            <Input id="url" name="url" placeholder="https://docs.google.com/…" />
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

/**
 * Chốt booking. Có báo giá đã gửi → chọn sẵn RV khách đồng ý (không có thì bản gửi mới nhất): giá, ngày, số khách, chương trình,
 * dịch vụ lấy từ RV đó; RV mới ở "Đã gửi" tự thành khách chốt. Hoặc tự nhập giá (vd. số từ Sheet).
 */
export function ConvertDialog({ r, sales, owner: ownerProp, assignable, today, quotes = [], variant, label, usdRate, ages, partner }: {
  /** Đại lý ăn chia của request → nhập giá bán cho khách thay vì giá booking */
  partner?: Partner;
  r: Lead;
  sales: { id: string; name: string }[];
  /** Sales phụ trách (tag trong code) */
  owner?: CodeSales;
  /** Request chưa chia sales → chọn sales phụ trách ngay trong dialog (danh sách người được chọn) */
  assignable?: SalesWithTag[];
  today: string;
  /** RV đã gửi / đã chốt (`quotesForBooking`), bản đầu tiên được chọn sẵn; trống = tự nhập giá */
  quotes?: (QuoteForBooking & { expired?: boolean })[];
  variant?: "default" | "outline" | "ghost";
  label?: string;
  /** Tỷ giá điền sẵn (Thông số kinh doanh) */
  usdRate: number;
  /** Mốc tuổi ở Thông số kinh doanh, dùng khi không lấy từ báo giá */
  ages: Ages;
}) {
  // ?chot=1: vừa ghi follow-up "Khách đồng ý" → mở sẵn dialog, rồi bỏ tham số khỏi URL
  const autoOpen = useSearchParams().get("chot") === "1";
  useEffect(() => {
    if (!autoOpen) return;
    const u = new URL(window.location.href);
    u.searchParams.delete("chot");
    window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
  }, [autoOpen]);
  const [pickedSales, setPickedSales] = useState(assignable?.length === 1 ? assignable[0].id : "");
  const picked = assignable?.find((s) => s.id === pickedSales);
  const owner = ownerProp ?? (picked ? { tag: picked.tag, salesCode: picked.salesCode } : undefined);
  const fromQuote = quotes[0];
  const [sourceId, setSourceId] = useState<string | undefined>(fromQuote?.id);
  const q = quotes.find((x) => x.id === sourceId);
  // Tiền tệ giá bán: theo tiền tệ đã báo khách (không có báo giá: USD). Đã báo USD thì giữ đúng số USD đó, tỷ giá nhập ở đây chỉ để ra VND
  const [currency, setCurrency] = useState<BookingCurrency>(fromQuote?.currency ?? "USD");
  const [fx, setFx] = useState(String(fromQuote?.usdRate || usdRate));
  const priced = (o: { landTourVN: number; landTourIntl: number; airfare: number }, cur = currency, rate = fx, src = q) =>
    pricesInBooking({ currency: cur, fxRate: Number(rate) || 1 }, { ...o, currency: src?.currency, usdRate: src?.usdRate });
  const first = q && priced(q);
  const [vn, setVn] = useState(first ? String(first.landTourVN) : "");
  const [intl, setIntl] = useState(first ? String(first.landTourIntl) : "");
  const [air, setAir] = useState(first ? String(first.airfare) : "");
  const total = (Number(vn) || 0) + (Number(intl) || 0) + (Number(air) || 0);
  // Đại lý ăn chia: giá báo giá là giá bán cho khách; xoá ô này thì nhập thẳng số đã chia. null = theo báo giá đang chọn
  const [sellText, setSell] = useState<string | null>(null);
  const share = partner?.sharePct != null ? partner : undefined, sell = sellText ?? (total > 0 && q ? String(total) : ""), auto = !!share && Number(sell) > 0;
  const guests = useGuests(fromQuote ?? { adults: r.pax ?? 2 }), paxNow = guests.pax;
  const [name, setName] = useState(r.customerName);
  const [start, setStart] = useState<string>(fromQuote?.startDate ?? r.travelStart ?? "");
  const [end, setEnd] = useState<string>(fromQuote?.endDate ?? (r.travelStart && r.days ? addDays(r.travelStart, r.days - 1) : ""));
  // Code của request chưa sửa tay, hoặc chưa có ngày (NA…) → tính lại theo tên / ngày lúc chốt; đã sửa tay → giữ, chỉ gợi ý
  const code = useTourCode(
    { name, sales: owner, start },
    r.code,
    isUndatedCode(r.code) || isSuggestedCode(r.code, { name: r.customerName, sales: owner, start: r.travelStart, days: r.days, pax: r.pax }),
  );
  // Giá theo cỡ nhóm: số khách lúc chốt khớp 1 cỡ nhóm của báo giá → gợi ý giá của cỡ đó
  const optionsOf = (x?: QuoteForBooking) => (x ? [{ pax: x.adults + x.children, landTourVN: x.landTourVN, landTourIntl: x.landTourIntl, airfare: x.airfare }, ...(x.tiers ?? [])] : []);
  const quotePax = q ? q.adults + q.children : 0;
  const options = optionsOf(q);
  // Có giá trẻ em thì cùng số khách chưa chắc cùng giá: bản chính phải đúng số trẻ em, giá cỡ nhóm chỉ đúng khi toàn người lớn
  const sameSplit = !q?.childRate || guests.children === q.children;
  const match = q ? options.find((o, i) => o.pax === paxNow && (i === 0 ? sameSplit : !q.childRate || !guests.children)) : undefined;
  const partyOf = (p: { adults: number; children: number }) => (q?.childRate ? partyText({ adults: p.adults, children: p.children }) : `${p.adults + p.children} khách`);
  const matchPrice = match && priced(match);
  const matchApplied = matchPrice && Number(vn) === matchPrice.landTourVN && Number(intl) === matchPrice.landTourIntl && Number(air) === matchPrice.airfare;
  const applyTier = (o: (typeof options)[number], cur = currency, rate = fx, src = q) => {
    const p = priced(o, cur, rate, src);
    setVn(String(p.landTourVN)); setIntl(String(p.landTourIntl)); setAir(String(p.airfare));
  };
  /** Đổi nguồn: RV khác → lấy lại giá, ngày, số khách, tiền tệ theo RV đó; tự nhập → chỉ xoá giá */
  const pick = (x?: QuoteForBooking) => {
    setSourceId(x?.id);
    if (!x) { setVn(""); setIntl(""); setAir(""); return; }
    guests.setV({ adults: String(x.adults), children: String(x.children), infants: String(x.infants) });
    if (x.startDate) setStart(x.startDate);
    if (x.endDate) setEnd(x.endDate);
    const rate = String(x.usdRate || usdRate);
    setCurrency(x.currency);
    setFx(rate);
    applyTier(optionsOf(x)[0], x.currency, rate, x);
  };
  const convert = usePriceConvert();
  // Đổi tiền tệ → quy lại giá: đang lấy theo báo giá thì tính từ giá báo giá, tự nhập thì quy số trong ô. Đổi tỷ giá chỉ quy lại giá của báo giá VND
  const base = q ? (matchApplied && match ? match : options[0]) : undefined;
  const onCurrency = (c: BookingCurrency) => {
    setCurrency(c);
    if (base) applyTier(base, c, fx);
    else { setVn(convert(vn, c, fx)); setIntl(convert(intl, c, fx)); setAir(convert(air, c, fx)); }
  };
  const onFx = (v: string) => {
    setFx(v);
    if (base && currency === "USD" && Number(v) > 0) applyTier(base, currency, v);
  };
  return (
    <ActionDialog
      trigger={<Button size="sm" variant={variant}><ArrowRightLeft /> {label ?? "Tạo booking"}</Button>}
      title="Tạo booking"
      info={
        q
          ? q.manual
            ? "Giá bán, ngày và số khách lấy từ RV đã chọn (giá tay, quy theo tiền tệ + tỷ giá đang chọn, sửa được). Điều hành tự thêm dịch vụ vào Phiếu điều tour."
            : "Giá bán, ngày, số khách và chương trình lấy từ RV đã chọn (quy theo tiền tệ + tỷ giá đang chọn, sửa được); RV đó thành Khách chốt. Dịch vụ trong RV tự thành dòng Phiếu điều tour (Pending) để điều hành xác nhận."
          : "Nhập giá bán (vd. từ báo giá trên Sheet) — booking tính doanh thu theo số này. Request chuyển Đã chốt (giữ chỗ thì vẫn đang theo); link tài liệu chuyển sang booking."
      }
      action={convertToBooking.bind(null, r.id)}
      defaultOpen={autoOpen}
      submitLabel="Tạo booking"
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          {quotes.length > 0 && (
            <fieldset className="sm:col-span-2">
              <legend className="mb-2 text-sm font-medium">Nguồn giá</legend>
              <div className="grid gap-2 text-sm">
                {quotes.map((x) => (
                  <label key={x.id} className="flex items-center gap-2">
                    <input type="radio" name="priceSource" checked={sourceId === x.id} onChange={() => pick(x)} />
                    <span>
                      <b className="font-medium">RV{x.revision}</b>{x.priceText && ` · ${x.priceText}`} · {x.children || x.infants ? partyText(x) : `${x.adults} khách`}
                      {x.agreed && <span className="text-emerald-700"> · {x.agreed}</span>}
                      {x.expired && !x.agreed && <span className="text-amber-700"> · báo giá đã hết hạn</span>}
                    </span>
                  </label>
                ))}
                <label className="flex items-center gap-2">
                  <input type="radio" name="priceSource" checked={!q} onChange={() => pick(undefined)} /> Tự nhập giá
                </label>
              </div>
              {!q && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Booking sẽ không có chương trình, dịch vụ và phiếu điều tour từ báo giá.</p>}
            </fieldset>
          )}
          {q && <input type="hidden" name="quoteId" value={q.id} />}
          {!r.salesId && assignable && (
            <Field label="Sales phụ trách *" htmlFor="salesId" error={e.salesId} className="sm:col-span-2">
              <NativeSelect id="salesId" name="salesId" value={pickedSales} onChange={(ev) => setPickedSales(ev.target.value)}>
                <option value="">— Chọn sales —</option>
                {assignable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
            </Field>
          )}
          <Field label="Tên khách *" htmlFor="customerName" error={e.customerName}>
            <Input id="customerName" name="customerName" value={name} onChange={(ev) => setName(ev.target.value)} />
          </Field>
          <Field label="Quốc tịch" htmlFor="nationality" error={e.nationality}><NationalitySelect id="nationality" defaultValue={r.nationality} /></Field>
          <BookingDatesFields required start={start} setStart={setStart} end={end} setEnd={setEnd} errors={e} />
          <ClosedAtField today={today} start={start} errors={e} />
          <GuestFields guests={guests} errors={e} ages={q ?? ages} />
          {q && paxNow > 0 && (match ? (
            !matchApplied && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm sm:col-span-2">
                <span>
                  Báo giá có giá cho nhóm <b>{match.pax} khách</b>: tổng {moneyCur(sellingPriceRaw(priced(match)), currency)}
                </span>
                <Button type="button" size="sm" variant="outline" onClick={() => applyTier(match)}>Dùng giá nhóm {match.pax} khách</Button>
              </div>
            )
          ) : (
            (paxNow !== quotePax || !sameSplit) && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 sm:col-span-2 dark:bg-amber-500/10 dark:text-amber-100">
                Báo giá RV{q.revision} tính cho {partyOf(q)}{q.tiers?.length ? ` (và nhóm ${q.tiers.map((t) => t.pax).join(", ")} khách)` : ""}, đang chốt {partyOf(guests)} — kiểm tra lại giá bán.
              </p>
            )
          ))}
          {q && !q.manual && paxNow > 0 && (paxNow !== quotePax || !sameSplit || (!!start && start !== q.startDate)) && (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm sm:col-span-2">
              Dịch vụ, số phòng, loại xe và giá vốn sẽ tính lại cho <b>{partyOf(guests)}</b>{start && start !== q.startDate && <>, ngày đến <b>{fmtDate(start)}</b></>}.
              {!!q.handCosts && ` ${q.handCosts} dòng giá vốn sửa tay / tự nhập giữ nguyên giá, kiểm lại ở Tính giá của booking.`}
            </p>
          )}
          <TourCodeField code={code} label="Code tour *" error={e.code} />
          <BookingCurrencyFields currency={currency} onCurrency={onCurrency} fxRate={fx} onFxRate={onFx} companyRate={usdRate} errors={e} />
          {share && <PartnerSellField partner={share} currency={currency} value={sell} onChange={setSell} error={e.partnerSell} />}
          {auto ? <><input type="hidden" name="landTourVN" value="0" /><input type="hidden" name="landTourIntl" value="0" /><input type="hidden" name="airfare" value="0" /></> : <>
          <Field label={`Land tour VN (${currency})`} htmlFor="landTourVN" error={e.landTourVN}><MoneyInput id="landTourVN" name="landTourVN" currency={currency} value={vn} onChange={setVn} /></Field>
          <Field label={`Land tour nước ngoài (${currency})`} htmlFor="landTourIntl"><MoneyInput id="landTourIntl" name="landTourIntl" currency={currency} value={intl} onChange={setIntl} /></Field>
          <Field label={`Vé máy bay — giá bán (${currency})`} htmlFor="airfare"><MoneyInput id="airfare" name="airfare" currency={currency} value={air} onChange={setAir} /></Field>
          </>}
          <Field label="Sales hỗ trợ" htmlFor="supportSalesId" info="Có sales hỗ trợ → hoa hồng 5% + 3%">
            <NativeSelect id="supportSalesId" name="supportSalesId" defaultValue="">
              <option value="">— Không —</option>
              {sales.filter((s) => s.id !== pickedSales).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <div className="rounded-lg bg-muted px-4 py-3 text-sm sm:col-span-2">
            {auto ? "Giá bán cho khách" : "Tổng giá bán"}: <b className={cn("tabular-nums", !auto && total === 0 && "text-amber-700")}>{moneyCur(auto ? Number(sell) : total, currency)}</b>
            {currency === "USD" && Number(fx) > 0 && <span className="text-muted-foreground"> ≈ {money(Math.round((auto ? Number(sell) : total) * Number(fx)))}đ</span>}
          </div>
        </>
      )}
    </ActionDialog>
  );
}

/** Đổi khách hàng của request: tên / SĐT / email trên request (và booking) lấy theo hồ sơ mới */
export function ChangeCustomerDialog({
  requestId,
  current,
  hasBooking,
}: {
  requestId: string;
  /** Khách đang gắn; `otherTrips` = số request khác của khách này (0 → cho xoá hồ sơ cũ) */
  current?: { id: string; name: string; otherTrips: number };
  hasBooking: boolean;
}) {
  return (
    <ActionDialog
      trigger={<Button variant="ghost" size="sm" className="-my-1"><UserRoundPen /> Đổi khách</Button>}
      title="Đổi khách hàng"
      action={changeRequestCustomer.bind(null, requestId)}
      submitLabel="Đổi khách"
      successMessage="Đã đổi khách hàng"
    >
      {(e) => <ChangeCustomerFields e={e} current={current} hasBooking={hasBooking} />}
    </ActionDialog>
  );
}

function ChangeCustomerFields({ e, current, hasBooking }: { e: Record<string, string>; current?: { id: string; name: string; otherTrips: number }; hasBooking: boolean }) {
  const [pick, setPick] = useState<CustomerPick>({ kind: "none" });
  const target = pick.kind === "existing" ? pick.customer : undefined;
  return (
    <>
      {current && (
        <p className="text-sm text-muted-foreground">
          Đang gắn: <b className="text-foreground">{current.name}</b> ({current.otherTrips ? `còn ${current.otherTrips} request khác` : "không có request khác"})
        </p>
      )}
      <Field label="Khách hàng mới *" htmlFor="cc-customer" error={e.customerId} className="min-w-0">
        <CustomerPicker id="cc-customer" value={pick} onChange={setPick} allowNew={false} excludeId={current?.id} />
      </Field>
      {target && (
        <p className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
          Request{hasBooking ? " và booking" : ""} chuyển sang <b>{target.name}</b>. Tên / SĐT / email{hasBooking ? " / quốc tịch" : ""} lấy theo hồ sơ mới; hồ sơ mới thiếu ô nào thì giữ thông tin đang có.
        </p>
      )}
      {current && current.otherTrips === 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="deleteOld" value="1" defaultChecked /> Xoá hồ sơ cũ “{current.name}” (không còn request nào)
        </label>
      )}
    </>
  );
}

/** Chia sales ngay ở thẻ Chuyến đi (Tổng quan request) */
export function AssignSalesSelect({ requestId, value, options, className }: { requestId: string; value?: string; options: { id: string; name: string }[]; className?: string }) {
  const [pending, start] = useRun();
  return (
    <NativeSelect
      aria-label="Sales phụ trách"
      className={className ?? "h-7 w-40 px-2"}
      value={value ?? ""}
      disabled={pending}
      onChange={(e) =>
        start(async () => {
          const r = await assignRequestSales(requestId, e.target.value || null);
          if (r.error) toast.error(r.error);
          else if (r.notice) toast.warning(`Đã chia sales. ${r.notice}`);
          else toast.success("Đã chia sales");
        })
      }
    >
      <option value="">— Chưa chia —</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </NativeSelect>
  );
}
