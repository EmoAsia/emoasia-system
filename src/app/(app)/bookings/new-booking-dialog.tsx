"use client";

import { MoneyInput } from "@/components/money-input";
import { NationalitySelect } from "@/components/nationality-select";
import { useState, type ReactNode } from "react";
import { CustomerPicker, type CustomerOption, type CustomerPick } from "@/components/customer-picker";
import { Plus } from "lucide-react";
import { createDirectBooking } from "@/app/actions/requests";
import { ActionDialog } from "@/components/action-dialog";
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
  sources, sales, me, meTag, canAssign, today, customer, trigger, usdRate,
}: {
  sources: string[];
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
}) {
  return (
    <ActionDialog
      trigger={trigger ?? <Button size="sm"><Plus /> Tạo booking</Button>}
      title="Tạo booking (không qua request)"
      info="Dùng cho khách quen, B2B, khách giới thiệu… App tự tạo request kèm nguồn rồi chốt luôn, nên booking vẫn có trong thống kê convert."
      action={createDirectBooking}
      submitLabel="Tạo booking"
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => <NewBookingFields e={e} sources={sources} sales={sales} me={me} meTag={meTag} canAssign={canAssign} today={today} customer={customer} usdRate={usdRate} />}
    </ActionDialog>
  );
}

function NewBookingFields({ e, sources, sales, me, meTag, canAssign, today, customer, usdRate }: { e: Record<string, string | undefined>; sources: string[]; sales: SalesOpt[]; me: string; meTag: CodeSales; canAssign: boolean; today: string; customer?: CustomerOption; usdRate: number }) {
  const [pick, setPick] = useState<CustomerPick>(customer ? { kind: "existing", customer } : { kind: "none" });
  const [name, setName] = useState(customer?.name ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [email, setEmail] = useState(customer?.email ?? "");
  const [nat, setNat] = useState({ key: 0, value: customer?.nationality ?? "" });
  const pickCustomer = (v: CustomerPick) => {
    setPick(v);
    if (v.kind === "existing") {
      setName(v.customer.name);
      setPhone(v.customer.phone);
      setEmail(v.customer.email);
      setNat((n) => ({ key: n.key + 1, value: v.customer.nationality }));
    } else if (v.kind === "new" && v.name) setName(v.name);
  };
  const [salesId, setSalesId] = useState(sales.some((s) => s.id === me) ? me : "");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [adults, setAdults] = useState("2");
  const [children, setChildren] = useState("0");
  const code = useTourCode({
    name,
    sales: canAssign ? sales.find((s) => s.id === salesId) : meTag,
    start,
    days: start && end && end >= start ? diffDays(start, end) + 1 : 0,
    pax: (Number(adults) || 0) + (Number(children) || 0),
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
    setVn(convert(vn, c, fx)); setIntl(convert(intl, c, fx)); setAir(convert(air, c, fx));
  };
  const num = (f: (v: string) => void) => (ev: React.ChangeEvent<HTMLInputElement>) => f(ev.target.value.replace(/\D/g, ""));
  return (
        <>
          <Field
            label="Khách hàng"
            htmlFor="nb-customer"
            className="min-w-0 sm:col-span-2"
            info="Chọn khách có sẵn: booking gắn vào hồ sơ đó, sửa tên / SĐT / email / quốc tịch bên dưới sẽ cập nhật hồ sơ. Không chọn: app tự ghép theo SĐT / email, không thấy thì tạo khách mới."
          >
            <CustomerPicker id="nb-customer" value={pick} onChange={pickCustomer} newHint="tạo hồ sơ khách khi lưu booking" />
          </Field>
          <Field label="Tên khách *" htmlFor="nb-name" error={e.customerName}><Input id="nb-name" name="customerName" value={name} onChange={(ev) => setName(ev.target.value)} /></Field>
          <Field label="Nguồn *" htmlFor="nb-source" error={e.source}>
            <NativeSelect id="nb-source" name="source" defaultValue="">
              <option value="">— Chọn —</option>
              {sources.map((s) => <option key={s} value={s}>{s}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Phone / WhatsApp" htmlFor="nb-phone"><Input id="nb-phone" name="phone" value={phone} onChange={(ev) => setPhone(ev.target.value)} /></Field>
          <Field label="Email" htmlFor="nb-email" error={e.email}><Input id="nb-email" name="email" type="email" value={email} onChange={(ev) => setEmail(ev.target.value)} /></Field>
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
          <Field label="Ngày chốt *" htmlFor="nb-closed" error={e.closedAt} info="Dùng để tính doanh thu KPI"><Input id="nb-closed" name="closedAt" type="date" defaultValue={today} /></Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Người lớn" htmlFor="nb-adults" error={e.adults}><Input id="nb-adults" name="adults" inputMode="numeric" value={adults} onChange={num(setAdults)} /></Field>
            <Field label="Trẻ em" htmlFor="nb-children"><Input id="nb-children" name="children" inputMode="numeric" value={children} onChange={num(setChildren)} /></Field>
          </div>
          <TourCodeField code={code} id="nb-code" label="Code tour *" error={e.code} noSalesHint="Chọn sales phụ trách để có tag sales trong code" />
          <BookingCurrencyFields idPrefix="nb-" currency={currency} onCurrency={onCurrency} fxRate={fx} onFxRate={setFx} companyRate={usdRate} errors={e} />
          <Field label={`Land tour VN (${currency})`} htmlFor="nb-vn" error={e.landTourVN}><MoneyInput id="nb-vn" name="landTourVN" currency={currency} value={vn} onChange={setVn} /></Field>
          <Field label={`Land tour nước ngoài (${currency})`} htmlFor="nb-intl"><MoneyInput id="nb-intl" name="landTourIntl" currency={currency} value={intl} onChange={setIntl} /></Field>
          <Field label={`Vé máy bay — giá bán (${currency})`} htmlFor="nb-air"><MoneyInput id="nb-air" name="airfare" currency={currency} value={air} onChange={setAir} /></Field>
          <Field label="Sales hỗ trợ" htmlFor="nb-support" error={e.supportSalesId} info="Có sales hỗ trợ → hoa hồng 5% + 3%">
            <NativeSelect id="nb-support" name="supportSalesId" defaultValue="">
              <option value="">— Không —</option>
              {sales.filter((s) => s.id !== (canAssign ? salesId : me)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </Field>
          <div className="rounded-lg bg-muted px-4 py-3 text-sm sm:col-span-2">
            Tổng giá bán: <b className="tabular-nums">{moneyCur(total, currency)}</b>
            {currency === "USD" && Number(fx) > 0 && <span className="text-muted-foreground"> ≈ {money(Math.round(total * Number(fx)))}đ</span>}
          </div>
        </>
  );
}
