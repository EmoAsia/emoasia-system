"use client";

import { ChannelFields, PartnerSellField, sharePartner, useChannel } from "@/components/channel-fields";
import type { Partner } from "@/lib/domain/channel";
import { ClosedAtField } from "@/components/closed-at-field";
import { MoneyInput } from "@/components/money-input";
import { NationalitySelect } from "@/components/nationality-select";
import { useState, type ReactNode } from "react";
import { CustomerField, useCustomerForm } from "@/components/customer-form";
import type { CustomerOption } from "@/components/customer-picker";
import { Plus } from "lucide-react";
import { createDirectBooking } from "@/app/actions/requests";
import { ActionDialog } from "@/components/action-dialog";
import { GuestFields, useGuests } from "@/components/guest-fields";
import type { Ages } from "@/lib/domain/guests";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { money, moneyCur } from "@/lib/format";
import { BookingCurrencyFields, usePriceConvert } from "@/components/booking-currency-fields";
import type { BookingCurrency } from "@/lib/domain/types";
import { TourCodeField, useTourCode, type CodeSales } from "@/components/tour-code-field";
import { BookingDatesFields } from "@/components/travel-dates-fields";
import { diffDays } from "@/lib/domain/dates";

type SalesOpt = { id: string; name: string } & CodeSales;

/** Tạo booking không qua request (khách quen, B2B, giới thiệu…) — app tự tạo request kèm nguồn rồi chốt */
export function NewBookingDialog({
  sources, partners, sales, me, meTag, canAssign, today, customer, trigger, usdRate, ages,
}: {
  sources: string[];
  /** Đại lý chọn được khi kênh B2B */
  partners: Partner[];
  sales: SalesOpt[];
  me: string;
  /** Tag của người đang tạo (khi không được chọn sales: booking giao cho chính mình) */
  meTag: CodeSales;
  canAssign: boolean;
  today: string;
  /** Mở từ hồ sơ khách → chọn sẵn khách này */
  customer?: CustomerOption;
  trigger?: ReactNode;
  /** Tỷ giá điền sẵn (Thông số kinh doanh) */
  usdRate: number;
  /** Mốc tuổi ở Thông số kinh doanh */
  ages: Ages;
}) {
  return (
    <ActionDialog
      trigger={trigger ?? <Button size="sm"><Plus /> Tạo booking</Button>}
      title="Tạo booking (không qua request)"
      info="Dùng cho khách quen, B2B, khách giới thiệu… App tự tạo request kèm nguồn nên booking vẫn có trong thống kê convert."
      action={createDirectBooking}
      submitLabel="Tạo booking"
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => <NewBookingFields e={e} sources={sources} partners={partners} sales={sales} me={me} meTag={meTag} canAssign={canAssign} today={today} customer={customer} usdRate={usdRate} ages={ages} />}
    </ActionDialog>
  );
}

function NewBookingFields({ e, sources, partners, sales, me, meTag, canAssign, today, customer, usdRate, ages }: { ages: Ages; e: Record<string, string | undefined>; sources: string[]; partners: Partner[]; sales: SalesOpt[]; me: string; meTag: CodeSales; canAssign: boolean; today: string; customer?: CustomerOption; usdRate: number }) {
  const cus = useCustomerForm({ customer });
  const { name, setName, phone, setPhone, email, setEmail, nat } = cus;
  const [salesId, setSalesId] = useState(sales.some((s) => s.id === me) ? me : "");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const ch = useChannel(), share = sharePartner(ch, partners);
  const [sell, setSell] = useState("");
  const auto = !!share && Number(sell) > 0;
  const guests = useGuests({ adults: 2 });
  const code = useTourCode({
    name,
    sales: canAssign ? sales.find((s) => s.id === salesId) : meTag,
    start,
    days: start && end && end >= start ? diffDays(start, end) + 1 : 0,
    pax: guests.pax,
  });
  const [vn, setVn] = useState("");
  const [intl, setIntl] = useState("");
  const [air, setAir] = useState("");
  const total = (Number(vn) || 0) + (Number(intl) || 0) + (Number(air) || 0);
  // Mặc định USD (khách nước ngoài); bán cho khách Việt chọn VND
  const [currency, setCurrency] = useState<BookingCurrency>("USD");
  const [fx, setFx] = useState(String(usdRate));
  const convert = usePriceConvert();
  const onCurrency = (c: BookingCurrency) => {
    setCurrency(c);
    setVn(convert(vn, c, fx)); setIntl(convert(intl, c, fx)); setAir(convert(air, c, fx)); setSell(convert(sell, c, fx));
  };
  return (
        <>
          <CustomerField id="nb-customer" form={cus} what="booking" error={e.customerId} className="sm:col-span-2" />
          <Field label="Tên khách *" htmlFor="nb-name" error={e.customerName}><Input id="nb-name" name="customerName" value={name} onChange={(ev) => setName(ev.target.value)} /></Field>
          <Field label="Nguồn *" htmlFor="nb-source" error={e.source}>
            <NativeSelect id="nb-source" name="source" defaultValue="" onChange={(ev) => ch.onSource(ev.target.value)}>
              <option value="">— Chọn —</option>
              {sources.map((s) => <option key={s} value={s}>{s}</option>)}
            </NativeSelect>
          </Field>
          <ChannelFields form={ch} partners={partners} idPrefix="nb-" errors={e} />
          <Field label="Phone / WhatsApp" htmlFor="nb-phone"><Input id="nb-phone" name="phone" value={phone} onChange={(ev) => setPhone(ev.target.value)} onBlur={() => cus.check()} /></Field>
          <Field label="Email" htmlFor="nb-email" error={e.email}><Input id="nb-email" name="email" type="email" value={email} onChange={(ev) => setEmail(ev.target.value)} onBlur={() => cus.check()} /></Field>
          <Field label="Quốc tịch" htmlFor="nb-nat" error={e.nationality}><NationalitySelect key={nat.key} id="nb-nat" defaultValue={nat.value} /></Field>
          {canAssign ? (
            <Field label="Sales phụ trách" htmlFor="nb-sales" error={e.salesId}>
              <NativeSelect id="nb-sales" name="salesId" value={salesId} onChange={(ev) => setSalesId(ev.target.value)}>
                <option value="">— Chọn —</option>
                {sales.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
            </Field>
          ) : <div />}
          <BookingDatesFields required idPrefix="nb-" start={start} setStart={setStart} end={end} setEnd={setEnd} errors={e} />
          <ClosedAtField idPrefix="nb-" today={today} start={start} errors={e} />
          <GuestFields guests={guests} errors={e} idPrefix="nb-" ages={ages} />
          <TourCodeField code={code} id="nb-code" label="Code tour *" error={e.code} noSalesHint="Chọn sales phụ trách để có tag sales trong code" />
          <BookingCurrencyFields idPrefix="nb-" currency={currency} onCurrency={onCurrency} fxRate={fx} onFxRate={setFx} companyRate={usdRate} errors={e} />
          {share && <PartnerSellField partner={share} currency={currency} value={sell} onChange={setSell} error={e.partnerSell} idPrefix="nb-" />}
          {auto ? <><input type="hidden" name="landTourVN" value="0" /><input type="hidden" name="landTourIntl" value="0" /><input type="hidden" name="airfare" value="0" /></> : <>
          <Field label={`Land tour VN (${currency})`} htmlFor="nb-vn" error={e.landTourVN}><MoneyInput id="nb-vn" name="landTourVN" currency={currency} value={vn} onChange={setVn} /></Field>
          <Field label={`Land tour nước ngoài (${currency})`} htmlFor="nb-intl"><MoneyInput id="nb-intl" name="landTourIntl" currency={currency} value={intl} onChange={setIntl} /></Field>
          <Field label={`Vé máy bay — giá bán (${currency})`} htmlFor="nb-air"><MoneyInput id="nb-air" name="airfare" currency={currency} value={air} onChange={setAir} /></Field>
          </>}
          <Field label="Sales hỗ trợ" htmlFor="nb-support" error={e.supportSalesId} info="Có sales hỗ trợ → hoa hồng 5% + 3%">
            <NativeSelect id="nb-support" name="supportSalesId" defaultValue="">
              <option value="">— Không —</option>
              {sales.filter((s) => s.id !== (canAssign ? salesId : me)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </Field>
          <div className="rounded-lg bg-muted px-4 py-3 text-sm sm:col-span-2">
            {auto ? "Giá bán cho khách" : "Tổng giá bán"}: <b className="tabular-nums">{moneyCur(auto ? Number(sell) : total, currency)}</b>
            {currency === "USD" && Number(fx) > 0 && <span className="text-muted-foreground"> ≈ {money(Math.round((auto ? Number(sell) : total) * Number(fx)))}đ</span>}
          </div>
        </>
  );
}
