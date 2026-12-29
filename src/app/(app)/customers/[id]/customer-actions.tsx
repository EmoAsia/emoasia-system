"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Merge, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteCustomer, mergeCustomers, updateCustomer, createAgency } from "@/app/actions/customers";
import { ActionDialog } from "@/components/action-dialog";
import { CustomerPicker, type CustomerOption, type CustomerPick } from "@/components/customer-picker";
import { Field, NativeSelect } from "@/components/form-field";
import { NationalitySelect } from "@/components/nationality-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { MERGE_FIELDS, customerHistory, type MergeField } from "@/lib/domain/customer";
import { cn } from "@/lib/utils";

type Profile = { id: string; name: string; phone: string; email: string; nationality: string; note: string; agency: boolean; sharePct?: number };

export function EditCustomerDialog({ c }: { c: Profile }) {
  const [agency, setAgency] = useState(c.agency);
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline"><Pencil /> Sửa</Button>}
      title="Sửa hồ sơ khách"
      info="Chuyến nào đang ghi đúng SĐT / email cũ của hồ sơ thì đổi theo."
      action={updateCustomer.bind(null, c.id)}
      className="sm:max-w-lg"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên khách *" htmlFor="cus-name" error={e.name} className="sm:col-span-2"><Input id="cus-name" name="name" defaultValue={c.name} /></Field>
          <Field label="Phone / WhatsApp" htmlFor="cus-phone" error={e.phone}><Input id="cus-phone" name="phone" defaultValue={c.phone} /></Field>
          <Field label="Email" htmlFor="cus-email" error={e.email}><Input id="cus-email" name="email" type="email" defaultValue={c.email} /></Field>
          <Field label="Loại hồ sơ" htmlFor="cus-agency" error={e.agency} info="Đại lý: chọn được ở ô Đối tác của request / booking B2B, hồ sơ hiện mọi chuyến họ gửi. Khách đi tour của đại lý vẫn là hồ sơ khách riêng.">
            <NativeSelect id="cus-agency" name="agency" value={agency ? "1" : "0"} onChange={(ev) => setAgency(ev.target.value === "1")}><option value="0">Khách</option><option value="1">Đại lý</option></NativeSelect>
          </Field>
          {agency && <Field label="Phần công ty (%)" htmlFor="cus-share" error={e.sharePct} info="Đại lý ăn chia lãi: công ty hưởng bấy nhiêu % của (giá bán cho khách − chi phí). Trống = đại lý mua theo giá thường. Đổi % chỉ áp cho booking gắn đại lý sau đó."><Input id="cus-share" name="sharePct" inputMode="decimal" defaultValue={c.sharePct} /></Field>}
          <Field label="Quốc tịch" htmlFor="cus-nat" error={e.nationality}><NationalitySelect id="cus-nat" defaultValue={c.nationality} /></Field>
          <Field label="Ghi chú" htmlFor="cus-note" error={e.note} className="sm:col-span-2" info="Điều cần nhớ cho mọi chuyến của khách: sở thích, dị ứng, dịp kỷ niệm">
            <Textarea id="cus-note" name="note" rows={4} defaultValue={c.note} />
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

export function AddAgencyDialog() {
  return (
    <ActionDialog trigger={<Button size="sm" variant="outline"><Plus /> Đại lý</Button>} title="Thêm đại lý" info="Đối tác B2B gửi khách. Có trong ô Đối tác của request / booking." action={createAgency} submitLabel="Thêm" successMessage="Đã thêm đại lý" className="sm:max-w-lg" formClassName="sm:grid-cols-2">
      {(e) => (
        <>
          <Field label="Tên đại lý *" htmlFor="ag-name" error={e.name} className="sm:col-span-2"><Input id="ag-name" name="name" /></Field>
          <Field label="Phone / WhatsApp" htmlFor="ag-phone" error={e.phone}><Input id="ag-phone" name="phone" /></Field>
          <Field label="Email" htmlFor="ag-email" error={e.email}><Input id="ag-email" name="email" type="email" /></Field>
          <Field label="Phần công ty (%)" htmlFor="ag-share" error={e.sharePct} info="Đại lý ăn chia lãi: công ty hưởng bấy nhiêu % của (giá bán cho khách − chi phí). Trống = đại lý mua theo giá thường. Đổi % chỉ áp cho booking gắn đại lý sau đó."><Input id="ag-share" name="sharePct" inputMode="decimal" /></Field>
          <Field label="Ghi chú" htmlFor="ag-note" error={e.note} className="sm:col-span-2"><Textarea id="ag-note" name="note" rows={3} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

const FIELD_LABEL: Record<MergeField, string> = { name: "Tên khách", phone: "Phone", email: "Email", nationality: "Quốc tịch" };

/** Gộp hồ sơ trùng vào hồ sơ đang mở. `suggest`: hồ sơ trùng SĐT / email → chọn sẵn */
export function MergeCustomerDialog({ c, suggest, trigger }: { c: Profile & { history: string }; suggest?: CustomerOption; trigger?: React.ReactNode }) {
  return (
    <ActionDialog
      trigger={trigger ?? <Button size="sm" variant="outline"><Merge /> Gộp hồ sơ</Button>}
      title="Gộp hồ sơ khách"
      action={mergeCustomers.bind(null, c.id)}
      submitLabel="Gộp"
      successMessage="Đã gộp hồ sơ"
      className="sm:max-w-xl"
    >
      {(e) => <MergeFields c={c} suggest={suggest} error={e.customerId} />}
    </ActionDialog>
  );
}

function MergeFields({ c, suggest, error }: { c: Profile & { history: string }; suggest?: CustomerOption; error?: string }) {
  const [pick, setPick] = useState<CustomerPick>(suggest ? { kind: "existing", customer: suggest } : { kind: "none" });
  const o = pick.kind === "existing" ? pick.customer : undefined;
  return (
    <>
      <Field label="Hồ sơ trùng *" htmlFor="merge-customer" error={error} className="min-w-0">
        <CustomerPicker id="merge-customer" value={pick} onChange={setPick} allowNew={false} excludeId={c.id} />
      </Field>
      {o && (
        <>
          <div className="overflow-hidden rounded-lg border text-sm">
            <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)] border-b bg-muted/40 text-xs text-muted-foreground [&>*]:px-3 [&>*]:py-1.5">
              <span>Thông tin</span><span>Hồ sơ này</span><span>Hồ sơ trùng</span>
            </div>
            {MERGE_FIELDS.map((f) => <MergeRow key={`${o.id}-${f}`} f={f} a={c[f]} b={o[f]} />)}
            <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)] [&>*]:px-3 [&>*]:py-2">
              <span className="text-xs text-muted-foreground">Chuyến</span><span>{c.history}</span><span>{customerHistory(o)}</span>
            </div>
          </div>
          <p className="text-sm">
            Mọi chuyến của <b>{o.name}</b> chuyển sang hồ sơ này, sau đó hồ sơ trùng bị xoá. SĐT / email không chọn được ghi vào Ghi chú.
          </p>
        </>
      )}
    </>
  );
}

/** 1 ô: hai bên khác nhau thì chọn giữ bên nào, một bên trống thì lấy bên kia */
function MergeRow({ f, a, b }: { f: MergeField; a: string; b: string }) {
  const [side, setSide] = useState<"keep" | "drop">("keep");
  const differ = !!a && !!b && a !== b;
  const used = differ ? side : a ? "keep" : "drop";
  const cell = (s: "keep" | "drop", v: string) => (
    <label className={cn("flex min-w-0 items-start gap-2 break-words", differ && "cursor-pointer", v && used === s ? "font-medium" : "text-muted-foreground", v && used !== s && "line-through")}>
      {differ && <input type="radio" name={`pick.${f}`} value={s} checked={side === s} onChange={() => setSide(s)} className="mt-1" aria-label={`${FIELD_LABEL[f]}: ${v}`} />}
      <span className="min-w-0 break-words">{v || "—"}</span>
    </label>
  );
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)] border-b [&>*]:px-3 [&>*]:py-2">
      <span className="text-xs text-muted-foreground">{FIELD_LABEL[f]}</span>
      {cell("keep", a)}
      {cell("drop", b)}
    </div>
  );
}

export function DeleteCustomerButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [pending, start] = useRun();
  const [gone, setGone] = useState(false);
  useEffect(() => { if (gone) router.push("/customers"); }, [gone, router]);
  return (
    <Button size="sm" variant="ghost" className="text-rose-700" disabled={pending || gone} onClick={async () => {
      if (!(await confirmDialog(`Xoá hồ sơ khách ${name}? Hồ sơ chưa có chuyến nào.`, "Xoá hồ sơ"))) return;
      start(async () => {
        const r = await deleteCustomer(id);
        if (r.error) return void toast.error(r.error);
        toast.success("Đã xoá hồ sơ");
        setGone(true);
      });
    }}>
      <Trash2 /> Xoá
    </Button>
  );
}
