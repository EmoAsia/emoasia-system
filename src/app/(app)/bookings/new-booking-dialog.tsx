"use client";

import { NationalitySelect } from "@/components/nationality-select";
import { useState } from "react";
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
  sources, sales, me, meTag, canAssign, today,
}: {
  sources: string[];
  sales: SalesOpt[];
  me: string;
  /** Tag của người đang tạo (khi không được chọn sales: booking giao cho chính mình) */
  meTag: CodeSales;
  canAssign: boolean;
  today: string;
}) {
  return (
    <ActionDialog
      trigger={<Button size="sm"><Plus /> Tạo booking</Button>}
      title="Tạo booking (không qua request)"
      description="Dùng cho khách quen, B2B, khách giới thiệu… App tự tạo request kèm nguồn rồi chốt luôn, nên booking vẫn có trong thống kê convert."
      action={createDirectBooking}
      submitLabel="Tạo booking"
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => <NewBookingFields e={e} sources={sources} sales={sales} me={me} meTag={meTag} canAssign={canAssign} today={today} />}
    </ActionDialog>
  );
}

function NewBookingFields({ e, sources, sales, me, meTag, canAssign, today }: { e: Record<string, string | undefined>; sources: string[]; sales: SalesOpt[]; me: string; meTag: CodeSales; canAssign: boolean; today: string }) {
  const [name, setName] = useState("");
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
          <Field label="Tên khách *" htmlFor="nb-name" error={e.customerName}><Input id="nb-name" name="customerName" value={name} onChange={(ev) => setName(ev.target.value)} /></Field>
          <Field label="Nguồn *" htmlFor="nb-source" error={e.source}>
            <NativeSelect id="nb-source" name="source" defaultValue="">
              <option value="">— Chọn —</option>
              {sources.map((s) => <option key={s} value={s}>{s}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Phone" htmlFor="nb-phone"><Input id="nb-phone" name="phone" /></Field>
          <Field label="Email" htmlFor="nb-email" error={e.email}><Input id="nb-email" name="email" type="email" /></Field>
          <Field label="Quốc tịch" htmlFor="nb-nat" error={e.nationality}><NationalitySelect id="nb-nat" /></Field>
          {canAssign ? (
            <Field label="Sales phụ trách" htmlFor="nb-sales" error={e.salesId}>
              <NativeSelect id="nb-sales" name="salesId" value={salesId} onChange={(ev) => setSalesId(ev.target.value)}>
                <option value="">— Chọn —</option>
                {sales.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
            </Field>
          ) : <div />}
          <TourCodeField code={code} id="nb-code" label="Code tour *" error={e.code} noSalesHint="Chọn sales phụ trách để có tag sales trong code" />
          <Field label="Ngày đến *" htmlFor="nb-start" error={e.startDate}><Input id="nb-start" name="startDate" type="date" value={start} onChange={(ev) => setStart(ev.target.value)} /></Field>
          <Field label="Ngày đi *" htmlFor="nb-end" error={e.endDate}><Input id="nb-end" name="endDate" type="date" value={end} onChange={(ev) => setEnd(ev.target.value)} /></Field>
          <Field label="Ngày chốt *" htmlFor="nb-closed" error={e.closedAt} hint="Dùng để tính doanh thu KPI"><Input id="nb-closed" name="closedAt" type="date" defaultValue={today} /></Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Người lớn" htmlFor="nb-adults" error={e.adults}><Input id="nb-adults" name="adults" inputMode="numeric" value={adults} onChange={num(setAdults)} /></Field>
            <Field label="Trẻ em" htmlFor="nb-children"><Input id="nb-children" name="children" inputMode="numeric" value={children} onChange={num(setChildren)} /></Field>
          </div>
          <Field label="Land tour VN (VND)" htmlFor="nb-vn"><Input id="nb-vn" name="landTourVN" inputMode="numeric" value={vn} onChange={num(setVn)} /></Field>
          <Field label="Land tour nước ngoài (VND)" htmlFor="nb-intl"><Input id="nb-intl" name="landTourIntl" inputMode="numeric" value={intl} onChange={num(setIntl)} /></Field>
          <Field label="Vé máy bay — giá bán (VND)" htmlFor="nb-air"><Input id="nb-air" name="airfare" inputMode="numeric" value={air} onChange={num(setAir)} /></Field>
          <div className="self-end rounded-lg bg-muted px-4 py-3 text-sm">Tổng giá bán: <b className="tabular-nums">{money(total)}đ</b></div>
        </>
  );
}
