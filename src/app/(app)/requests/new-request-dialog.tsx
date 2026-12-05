"use client";

import { useActionState, useMemo, useState } from "react";
import { Plus, RotateCcw } from "lucide-react";
import { createRequest, lookupCustomer, type FormState } from "@/app/actions/requests";
import { Field, NativeSelect } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { buildTourCode, salesTag } from "@/lib/domain/code";

interface SalesOpt {
  id: string;
  name: string;
  tag?: string;
  salesCode?: string;
}

export function NewRequestDialog({
  canAssign,
  sales,
  me,
  sources,
  today,
}: {
  canAssign: boolean;
  sales: SalesOpt[];
  me: Omit<SalesOpt, "name">;
  sources: string[];
  today: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createRequest, {});
  const [name, setName] = useState("");
  const [salesId, setSalesId] = useState(canAssign ? "" : me.id);
  const [start, setStart] = useState("");
  const [days, setDays] = useState("");
  const [pax, setPax] = useState("");
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [returning, setReturning] = useState<{ name: string; trips: number } | null>(null);
  const check = async (form: HTMLFormElement | null) => {
    if (!form) return;
    const fd = new FormData(form);
    setReturning(await lookupCustomer(String(fd.get("phone") ?? ""), String(fd.get("email") ?? "")));
  };
  const e = state.fieldErrors ?? {};

  const s = canAssign ? sales.find((x) => x.id === salesId) : me;
  // Code chạy theo tên / sales / ngày đến / số ngày / số khách; chưa chọn sales → xem trước với tag XX (không gửi đi, server sinh khi chia sales)
  const preview = useMemo(
    () => (name.trim() ? buildTourCode({ start: start || undefined, tag: s ? salesTag({ codeTag: s.tag, salesCode: s.salesCode }) : "XX", name, days: Number(days) || 0, pax: Number(pax) || 0 }) : ""),
    [s, name, start, days, pax],
  );
  const suggested = s ? preview : "";
  const manual = codeTouched && code.trim() !== "";

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> Request mới
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Request mới</DialogTitle>
          <DialogDescription>Code tour được gợi ý tự động, có thể sửa.</DialogDescription>
        </DialogHeader>
        <form action={action} className="grid gap-4 sm:grid-cols-2">
          <Field label="Tên khách *" htmlFor="customerName" error={e.customerName} className="sm:col-span-2">
            <Input id="customerName" name="customerName" value={name} onChange={(ev) => setName(ev.target.value)} placeholder="Ms. Alice Walker" />
          </Field>
          {canAssign && (
            <Field label="Chia cho sales" htmlFor="salesId" error={e.salesId}>
              <NativeSelect id="salesId" name="salesId" value={salesId} onChange={(ev) => setSalesId(ev.target.value)}>
                <option value="">— Chưa chia —</option>
                {sales.map((x) => (
                  <option key={x.id} value={x.id}>{x.name}</option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label="Nguồn" htmlFor="source">
            <NativeSelect id="source" name="source" defaultValue="">
              <option value="">—</option>
              {sources.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Phone / WhatsApp" htmlFor="phone">
            <Input id="phone" name="phone" onBlur={(e) => check(e.currentTarget.form)} />
          </Field>
          <Field label="Email" htmlFor="email" error={e.email}>
            <Input id="email" name="email" type="email" onBlur={(e) => check(e.currentTarget.form)} />
          </Field>
          {returning && (
            <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900 sm:col-span-2 dark:bg-violet-950/30 dark:text-violet-200">
              Khách cũ: <b>{returning.name}</b> — đã có {returning.trips} chuyến. Request mới sẽ được gắn vào hồ sơ khách này.
            </div>
          )}
          <Field label="Quốc tịch" htmlFor="nationality">
            <Input id="nationality" name="nationality" placeholder="Philippines" />
          </Field>
          <Field label="Ngày nhận" htmlFor="receivedAt">
            <Input id="receivedAt" name="receivedAt" type="date" defaultValue={today} />
          </Field>
          <Field label="Ngày đến (nếu đã rõ)" htmlFor="travelStart" error={e.travelStart}>
            <Input id="travelStart" name="travelStart" type="date" value={start} onChange={(ev) => setStart(ev.target.value)} />
          </Field>
          <Field label="Ngày đi khách ghi (tự do)" htmlFor="travelDateText">
            <Input id="travelDateText" name="travelDateText" placeholder="April 19 to 25, dec…" />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Số khách" htmlFor="pax" error={e.pax}>
              <Input id="pax" name="pax" inputMode="numeric" value={pax} onChange={(ev) => setPax(ev.target.value)} />
            </Field>
            <Field label="Số ngày" htmlFor="days" error={e.days}>
              <Input id="days" name="days" inputMode="numeric" value={days} onChange={(ev) => setDays(ev.target.value)} />
            </Field>
          </div>
          <Field label="Ref package" htmlFor="refPackage">
            <Input id="refPackage" name="refPackage" placeholder="5D4N" />
          </Field>
          <Field
            label="Code tour"
            htmlFor="code"
            hint={
              manual
                ? "Đã sửa tay — xoá trắng hoặc bấm “Theo gợi ý” để code tự chạy theo các ô trên"
                : !s && preview
                  ? "Chọn sales để có tag sales trong code (chưa chia thì code được tạo khi chia sales)"
                  : "Tự chạy theo tên khách, sales, ngày đến, số ngày, số khách — sửa tay được"
            }
            className="sm:col-span-2"
          >
            <div className="flex gap-2">
              <Input
                id="code"
                name="code"
                className="font-mono"
                value={manual ? code : suggested}
                placeholder={preview || "Nhập tên khách để có code"}
                onChange={(ev) => {
                  setCodeTouched(true);
                  setCode(ev.target.value);
                }}
              />
              {manual && suggested && code !== suggested && (
                <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" onClick={() => { setCodeTouched(false); setCode(""); }}>
                  <RotateCcw /> Theo gợi ý
                </Button>
              )}
            </div>
          </Field>
          <Field label="Notes của khách" htmlFor="customerNotes" className="sm:col-span-2">
            <Textarea id="customerNotes" name="customerNotes" rows={2} placeholder="Hanoi - Sapa - Halong…" />
          </Field>
          <Field label="Notes của lead" htmlFor="leadNotes" className="sm:col-span-2">
            <Textarea id="leadNotes" name="leadNotes" rows={2} />
          </Field>
          {state.error && (
            <Alert variant="destructive" className="sm:col-span-2">
              <AlertDescription>{state.error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter className="sm:col-span-2">
            <Button type="submit" disabled={pending}>{pending ? "Đang lưu…" : "Tạo request"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
