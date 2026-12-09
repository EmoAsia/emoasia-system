"use client";

import { NationalitySelect } from "@/components/nationality-select";
import { useState, type ReactNode } from "react";
import { CustomerPicker, type CustomerOption, type CustomerPick } from "@/components/customer-picker";
import { Plus } from "lucide-react";
import { createDirectBooking } from "@/app/actions/requests";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { money } from "@/lib/format";
import { TourCodeField, useTourCode, type CodeSales } from "@/components/tour-code-field";
import { diffDays } from "@/lib/domain/dates";

type SalesOpt = { id: string; name: string } & CodeSales;

/** Tạo booking không qua request (khách quen, B2B, giới thiệu…) — app tự tạo request kèm nguồn rồi chốt */
export function NewBookingDialog({
  sources, sales, me, meTag, canAssign, today, customer, trigger,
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
      {(e) => <NewBookingFields e={e} sources={sources} sales={sales} me={me} meTag={meTag} canAssign={canAssign} today={today} customer={customer} />}
    </ActionDialog>
  );
}

function NewBookingFields({ e, sources, sales, me, meTag, canAssign, today, customer }: { e: Record<string, string | undefined>; sources: string[]; sales: SalesOpt[]; me: string; meTag: CodeSales; canAssign: boolean; today: string; customer?: CustomerOption }) {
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
          <Field label="Phone" htmlFor="nb-phone"><Input id="nb-phone" name="phone" value={phone} onChange={(ev) => setPhone(ev.target.value)} /></Field>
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
          <Field label="Ngày đến *" htmlFor="nb-start" error={e.startDate}><Input id="nb-start" name="startDate" type="date" value={start} onChange={(ev) => setStart(ev.target.value)} /></Field>
          <Field label="Ngày đi *" htmlFor="nb-end" error={e.endDate}><Input id="nb-end" name="endDate" type="date" value={end} onChange={(ev) => setEnd(ev.target.value)} /></Field>
          <Field label="Ngày chốt *" htmlFor="nb-closed" error={e.closedAt} info="Dùng để tính doanh thu KPI"><Input id="nb-closed" name="closedAt" type="date" defaultValue={today} /></Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Người lớn" htmlFor="nb-adults" error={e.adults}><Input id="nb-adults" name="adults" inputMode="numeric" value={adults} onChange={num(setAdults)} /></Field>
            <Field label="Trẻ em" htmlFor="nb-children"><Input id="nb-children" name="children" inputMode="numeric" value={children} onChange={num(setChildren)} /></Field>
          </div>
          <TourCodeField code={code} id="nb-code" label="Code tour *" error={e.code} noSalesHint="Chọn sales phụ trách để có tag sales trong code" />
          <Field label="Land tour VN (VND)" htmlFor="nb-vn"><Input id="nb-vn" name="landTourVN" inputMode="numeric" value={vn} onChange={num(setVn)} /></Field>
          <Field label="Land tour nước ngoài (VND)" htmlFor="nb-intl"><Input id="nb-intl" name="landTourIntl" inputMode="numeric" value={intl} onChange={num(setIntl)} /></Field>
          <Field label="Vé máy bay — giá bán (VND)" htmlFor="nb-air"><Input id="nb-air" name="airfare" inputMode="numeric" value={air} onChange={num(setAir)} /></Field>
          <div className="self-end rounded-lg bg-muted px-4 py-3 text-sm">Tổng giá bán: <b className="tabular-nums">{money(total)}đ</b></div>
        </>
  );
}
