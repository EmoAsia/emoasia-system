"use client";

import { MoneyInput } from "@/components/money-input";
import { TourPackageField, type TourOption } from "../tour-package-field";
import { NationalitySelect } from "@/components/nationality-select";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ArrowRightLeft, CalendarClock, Pencil, UserRoundPen } from "lucide-react";
import { addDocument, addFollowUp, assignRequestSales, changeRequestCustomer, convertToBooking, setRequestStatus, updateRequest } from "@/app/actions/requests";
import { CustomerPicker, type CustomerPick } from "@/components/customer-picker";
import { BookingDatesFields, TravelDatesFields } from "@/components/travel-dates-fields";
import { ActionDialog, InlineActionForm } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { addDays, diffDays } from "@/lib/domain/dates";
import { TourCodeField, suggestTourCode, useTourCode, type CodeSales } from "@/components/tour-code-field";
import { DOCUMENT_KIND_LABEL, REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { DOCUMENT_KINDS, type Lead, type RequestStatus } from "@/lib/domain/types";
import { money } from "@/lib/format";

export function StatusDialog({ id, status, nextFollowUpAt }: { id: string; status: RequestStatus; nextFollowUpAt?: string }) {
  const [s, setS] = useState<RequestStatus>(status);
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><CalendarClock /> Trạng thái</Button>}
      title="Cập nhật trạng thái"
      action={setRequestStatus.bind(null, id)}
    >
      {(e) => (
        <>
          <Field label="Trạng thái" htmlFor="status" error={e.status} info="Tự chuyển: gửi báo giá trong app → Đã gửi báo giá; ghi follow-up → Đang follow up; chốt booking → Đã chốt. Chỉ chọn tay khi làm ngoài app (vd. báo giá gửi qua Sheet).">
            <NativeSelect id="status" name="status" value={s} onChange={(ev) => setS(ev.target.value as RequestStatus)}>
              {(["NEW", "CONTACTED", "QUOTED", "FOLLOW_UP", "LOST"] as const).map((x) => (
                <option key={x} value={x}>{REQUEST_STATUS_LABEL[x]}</option>
              ))}
            </NativeSelect>
          </Field>
          {s === "LOST" ? (
            <Field label="Lý do không chốt *" htmlFor="lostReason" error={e.lostReason}>
              <Textarea id="lostReason" name="lostReason" rows={2} />
            </Field>
          ) : (
            <Field label="Ngày follow-up tiếp theo" htmlFor="nextFollowUpAt">
              <Input id="nextFollowUpAt" name="nextFollowUpAt" type="date" defaultValue={nextFollowUpAt} />
            </Field>
          )}
        </>
      )}
    </ActionDialog>
  );
}

type SalesWithTag = { id: string; name: string } & CodeSales;

export function EditRequestDialog({
  r,
  canAssign,
  sales,
  sources,
  tours,
}: {
  r: Lead;
  canAssign: boolean;
  /** Danh sách sales (kèm tag để gợi ý code) */
  sales: SalesWithTag[];
  sources: string[];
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
      {(e) => <EditRequestFields e={e} r={r} canAssign={canAssign} sales={sales} sources={sources} tours={tours} />}
    </ActionDialog>
  );
}

/** Ô nhập của form sửa request: code tour chạy theo tên / sales / ngày đến / số ngày / số khách nếu code hiện tại chưa sửa tay */
function EditRequestFields({ e, r, canAssign, sales, sources, tours }: { e: Record<string, string | undefined>; r: Lead; canAssign: boolean; sales: SalesWithTag[]; sources: string[]; tours?: TourOption[] }) {
  const [name, setName] = useState(r.customerName);
  const [salesId, setSalesId] = useState(r.salesId ?? "");
  const [start, setStart] = useState(r.travelStart ?? "");
  const [pax, setPax] = useState(r.pax ? String(r.pax) : "");
  const [days, setDays] = useState(r.days ? String(r.days) : "");
  const s = sales.find((x) => x.id === salesId);
  const owner = sales.find((x) => x.id === r.salesId);
  const code = useTourCode(
    { name, sales: s, start, days: Number(days) || 0, pax: Number(pax) || 0 },
    r.code,
    suggestTourCode({ name: r.customerName, sales: owner, start: r.travelStart, days: r.days, pax: r.pax }),
  );
  return (
        <>
          <Field label="Tên khách *" htmlFor="customerName" error={e.customerName} className="sm:col-span-2">
            <Input id="customerName" name="customerName" value={name} onChange={(ev) => setName(ev.target.value)} />
          </Field>
          {canAssign ? (
            <Field label="Sales" htmlFor="salesId">
              <NativeSelect id="salesId" name="salesId" value={salesId} onChange={(ev) => setSalesId(ev.target.value)}>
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
            <NativeSelect id="source" name="source" defaultValue={r.source ?? ""}>
              <option value="">—</option>
              {sources.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Ads ID" htmlFor="adId" error={e.adId}><Input id="adId" name="adId" defaultValue={r.adId} className="font-mono" inputMode="numeric" /></Field>
          <Field label="Phone" htmlFor="phone"><Input id="phone" name="phone" defaultValue={r.phone} /></Field>
          <Field label="Email" htmlFor="email" error={e.email}><Input id="email" name="email" defaultValue={r.email} /></Field>
          <Field label="Quốc tịch" htmlFor="nationality" error={e.nationality}><NationalitySelect id="nationality" defaultValue={r.nationality} /></Field>
          <Field label="Ngày nhận" htmlFor="receivedAt"><Input id="receivedAt" name="receivedAt" type="date" defaultValue={r.receivedAt} /></Field>
          <Field label="Số khách" htmlFor="pax" error={e.pax}><Input id="pax" name="pax" inputMode="numeric" value={pax} onChange={(ev) => setPax(ev.target.value)} /></Field>
          <TravelDatesFields className="sm:col-span-2" start={start} setStart={setStart} days={days} setDays={setDays} defaultText={r.travelDateText} errors={e} />
          {tours ? (
            <TourPackageField tours={tours} defaultTourId={r.tourProductId} defaultRef={r.refPackage} days={Number(days) || undefined} error={e.tourProductId} />
          ) : (
            <Field label="Ref package" htmlFor="refPackage"><Input id="refPackage" name="refPackage" defaultValue={r.refPackage} /></Field>
          )}
          <TourCodeField code={code} />
          <Field label="Notes khách" htmlFor="customerNotes" className="sm:col-span-2"><Textarea id="customerNotes" name="customerNotes" rows={2} defaultValue={r.customerNotes} /></Field>
        </>
  );
}

export function AddFollowUpForm({ requestId, today }: { requestId: string; today: string }) {
  return (
    <InlineActionForm action={addFollowUp.bind(null, requestId)} submitLabel="Ghi follow-up" successMessage="Đã ghi follow-up" className="rounded-lg border bg-muted/30 p-4 sm:grid-cols-2">
      {(e) => (
        <>
          <Field label="Ngày follow-up" htmlFor="date" error={e.date}>
            <Input id="date" name="date" type="date" defaultValue={today} />
          </Field>
          <Field label="Hẹn lần tiếp theo" htmlFor="nextFollowUpAt" hint="Bỏ trống = sau 3 ngày">
            <Input id="nextFollowUpAt" name="nextFollowUpAt" type="date" defaultValue={addDays(today, 3)} />
          </Field>
          <Field label="Feedback của khách" htmlFor="feedback" error={e.feedback} className="sm:col-span-2">
            <Textarea id="feedback" name="feedback" rows={2} placeholder="Khách đang so sánh giá, hẹn trả lời cuối tuần…" />
          </Field>
        </>
      )}
    </InlineActionForm>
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

export interface QuoteForBooking {
  id: string;
  revision: number;
  /** Bản giá tay: không sinh dòng Phiếu điều tour */
  manual?: boolean;
  startDate?: string;
  endDate?: string;
  adults: number;
  children: number;
  landTourVN: number;
  landTourIntl: number;
  airfare: number;
  /** Giá điền sẵn cho các cỡ nhóm khác của báo giá */
  tiers?: { pax: number; landTourVN: number; landTourIntl: number; airfare: number }[];
}

/**
 * Chốt booking. Có báo giá đã gửi → sales chọn: giá theo báo giá (từ danh mục: sinh dòng Phiếu điều tour; giá tay: không)
 * hoặc không theo báo giá, tự nhập giá (vd. số từ Sheet). Không có báo giá → tự nhập giá.
 */
export function ConvertDialog({ r, sales, owner: ownerProp, assignable, today, fromQuote, variant, label }: {
  r: Lead;
  sales: { id: string; name: string }[];
  /** Sales phụ trách (tag trong code) */
  owner?: CodeSales;
  /** Request chưa chia sales → chọn sales phụ trách ngay trong dialog (danh sách người được chọn) */
  assignable?: SalesWithTag[];
  today: string;
  fromQuote?: QuoteForBooking;
  variant?: "default" | "outline";
  label?: string;
}) {
  const [pickedSales, setPickedSales] = useState(assignable?.length === 1 ? assignable[0].id : "");
  const picked = assignable?.find((s) => s.id === pickedSales);
  const owner = ownerProp ?? (picked ? { tag: picked.tag, salesCode: picked.salesCode } : undefined);
  const [useQuote, setUseQuote] = useState(!!fromQuote);
  const q = useQuote ? fromQuote : undefined;
  const [vn, setVn] = useState(q ? String(q.landTourVN) : "");
  const [intl, setIntl] = useState(q ? String(q.landTourIntl) : "");
  const [air, setAir] = useState(q ? String(q.airfare) : "");
  const total = (Number(vn) || 0) + (Number(intl) || 0) + (Number(air) || 0);
  const [adults, setAdults] = useState(String(fromQuote?.adults ?? r.pax ?? 2));
  const [children, setChildren] = useState(String(fromQuote?.children ?? 0));
  const paxNow = (Number(adults) || 0) + (Number(children) || 0);
  const [name, setName] = useState(r.customerName);
  const [start, setStart] = useState(fromQuote?.startDate ?? r.travelStart ?? "");
  const [end, setEnd] = useState(fromQuote?.endDate ?? (r.travelStart && r.days ? addDays(r.travelStart, r.days - 1) : ""));
  // Code của request chưa sửa tay → tính lại theo ngày / số khách lúc chốt; đã sửa tay → giữ, chỉ gợi ý
  const code = useTourCode(
    { name, sales: owner, start, days: start && end && end >= start ? diffDays(start, end) + 1 : 0, pax: paxNow },
    r.code,
    suggestTourCode({ name: r.customerName, sales: owner, start: r.travelStart, days: r.days, pax: r.pax }),
  );
  // Giá theo cỡ nhóm: số khách lúc chốt khớp 1 cỡ nhóm của báo giá → gợi ý giá của cỡ đó
  const quotePax = fromQuote ? fromQuote.adults + fromQuote.children : 0;
  const options = fromQuote ? [{ pax: quotePax, landTourVN: fromQuote.landTourVN, landTourIntl: fromQuote.landTourIntl, airfare: fromQuote.airfare }, ...(fromQuote.tiers ?? [])] : [];
  const match = q ? options.find((o) => o.pax === paxNow) : undefined;
  const matchApplied = match && Number(vn) === match.landTourVN && Number(intl) === match.landTourIntl && Number(air) === match.airfare;
  const applyTier = (o: (typeof options)[number]) => {
    setVn(String(o.landTourVN));
    setIntl(String(o.landTourIntl));
    setAir(String(o.airfare));
  };
  const pick = (fromApp: boolean) => {
    setUseQuote(fromApp);
    setVn(fromApp && fromQuote ? String(fromQuote.landTourVN) : "");
    setIntl(fromApp && fromQuote ? String(fromQuote.landTourIntl) : "");
    setAir(fromApp && fromQuote ? String(fromQuote.airfare) : "");
  };
  return (
    <ActionDialog
      trigger={<Button size="sm" variant={variant}><ArrowRightLeft /> {label ?? (fromQuote ? `Khách chốt RV${fromQuote.revision} → tạo booking` : "Chốt booking")}</Button>}
      title={q ? `Chốt booking từ báo giá RV${q.revision}` : "Chốt booking"}
      description={
        q
          ? q.manual
            ? "Giá bán, ngày và số khách lấy từ báo giá giá tay (đã quy ra VND, sửa được). Điều hành tự thêm dịch vụ vào Phiếu điều tour."
            : "Giá bán, ngày và số khách lấy từ báo giá (sửa được). Các dịch vụ trong báo giá tự thành dòng Phiếu điều tour (Pending) để điều hành xác nhận."
          : "Nhập giá bán (vd. từ báo giá trên Sheet) — booking tính doanh thu theo số này. Request chuyển Đã chốt; link tài liệu chuyển sang booking."
      }
      action={convertToBooking.bind(null, r.id)}
      submitLabel="Tạo booking"
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          {fromQuote && (
            <fieldset className="sm:col-span-2">
              <legend className="mb-2 text-sm font-medium">Giá bán lấy từ</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <label className="flex items-center gap-2">
                  <input type="radio" name="priceSource" checked={useQuote} onChange={() => pick(true)} /> Báo giá RV{fromQuote.revision} ({fromQuote.manual ? "giá tay" : "từ danh mục"})
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="priceSource" checked={!useQuote} onChange={() => pick(false)} /> Không theo báo giá, tự nhập giá
                </label>
              </div>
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
          <Field label="Ngày chốt *" htmlFor="closedAt" error={e.closedAt} info="Dùng để tính doanh thu KPI">
            <Input id="closedAt" name="closedAt" type="date" defaultValue={today} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Người lớn" htmlFor="adults" error={e.adults}><Input id="adults" name="adults" inputMode="numeric" value={adults} onChange={(ev) => setAdults(ev.target.value.replace(/\D/g, ""))} /></Field>
            <Field label="Trẻ em" htmlFor="children"><Input id="children" name="children" inputMode="numeric" value={children} onChange={(ev) => setChildren(ev.target.value.replace(/\D/g, ""))} /></Field>
          </div>
          {q && paxNow > 0 && (match ? (
            !matchApplied && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm sm:col-span-2">
                <span>
                  Báo giá có giá cho nhóm <b>{match.pax} khách</b>: tổng {money(match.landTourVN + match.landTourIntl + match.airfare)}đ
                  {!q.manual && match.pax !== quotePax && <span className="block text-xs text-muted-foreground">Dòng Phiếu điều tour vẫn theo số lượng của nhóm {quotePax} khách — điều hành chỉnh lại.</span>}
                </span>
                <Button type="button" size="sm" variant="outline" onClick={() => applyTier(match)}>Dùng giá nhóm {match.pax} khách</Button>
              </div>
            )
          ) : (
            paxNow !== quotePax && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 sm:col-span-2 dark:bg-amber-500/10 dark:text-amber-100">
                Báo giá RV{q.revision} tính cho {quotePax} khách{q.tiers?.length ? ` (và nhóm ${q.tiers.map((t) => t.pax).join(", ")} khách)` : ""}, đang chốt {paxNow} khách — kiểm tra lại giá bán.
              </p>
            )
          ))}
          <TourCodeField code={code} label="Code tour *" error={e.code} />
          <Field label="Land tour VN (VND)" htmlFor="landTourVN"><MoneyInput id="landTourVN" name="landTourVN" value={vn} onChange={setVn} /></Field>
          <Field label="Land tour nước ngoài (VND)" htmlFor="landTourIntl"><MoneyInput id="landTourIntl" name="landTourIntl" value={intl} onChange={setIntl} /></Field>
          <Field label="Vé máy bay — giá bán (VND)" htmlFor="airfare"><MoneyInput id="airfare" name="airfare" value={air} onChange={setAir} /></Field>
          <Field label="Sales hỗ trợ" htmlFor="supportSalesId" info="Có sales hỗ trợ → hoa hồng 5% + 3%">
            <NativeSelect id="supportSalesId" name="supportSalesId" defaultValue="">
              <option value="">— Không —</option>
              {sales.filter((s) => s.id !== pickedSales).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <div className="rounded-lg bg-muted px-4 py-3 text-sm sm:col-span-2">
            Tổng giá bán: <b className="tabular-nums">{money(total)}đ</b>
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
  /** Khách đang gắn; `otherTrips` = số chuyến khác của khách này (0 → cho xoá hồ sơ cũ) */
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
          Đang gắn: <b className="text-foreground">{current.name}</b> ({current.otherTrips ? `còn ${current.otherTrips} chuyến khác` : "không có chuyến khác"})
        </p>
      )}
      <Field label="Khách hàng mới *" htmlFor="cc-customer" error={e.customerId} className="min-w-0">
        <CustomerPicker id="cc-customer" value={pick} onChange={setPick} allowNew={false} excludeId={current?.id} />
      </Field>
      {target && (
        <p className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
          Request{hasBooking ? " và booking" : ""} chuyển sang <b>{target.name}</b>. Tên / SĐT / email{hasBooking ? " / quốc tịch" : ""} lấy theo hồ sơ mới.
        </p>
      )}
      {current && current.otherTrips === 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="deleteOld" value="1" defaultChecked /> Xoá hồ sơ cũ “{current.name}” (không còn chuyến nào)
        </label>
      )}
    </>
  );
}

/** Chia sales ngay ở thẻ Chuyến đi (Tổng quan request) */
export function AssignSalesSelect({ requestId, value, options }: { requestId: string; value?: string; options: { id: string; name: string }[] }) {
  const [pending, start] = useTransition();
  return (
    <NativeSelect
      aria-label="Sales phụ trách"
      className="h-7 w-40 px-2"
      value={value ?? ""}
      disabled={pending}
      onChange={(e) =>
        start(async () => {
          const r = await assignRequestSales(requestId, e.target.value || null);
          if (r.error) toast.error(r.error);
          else toast.success("Đã chia sales");
        })
      }
    >
      <option value="">— Chưa chia —</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </NativeSelect>
  );
}
