"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useActionState, useEffect, useState } from "react";
import { CalendarClock, Pencil, Plus, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { assignResource, previewShift, removeAssignment, saveResource, shiftTour } from "@/app/actions/resources";
import { ActionDialog, keepValues } from "@/components/action-dialog";
import { ChangeImpact } from "@/components/change-impact";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { NumField } from "@/components/num-cell";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/money-input";
import { Label } from "@/components/ui/label";
import { guard, useRun } from "@/components/use-run";
import { REGIONS, REGION_LABEL } from "@/lib/domain/catalog";
import { RESOURCE_KINDS, RESOURCE_KIND_LABEL, isAvailable, type Assignment, type Resource } from "@/lib/domain/resources";

export function ResourceDialog({ r }: { r?: Resource }) {
  return (
    <ActionDialog
      trigger={r ? <Button variant="ghost" size="icon" aria-label={`Sửa ${r.name}`}><Pencil /></Button> : <Button size="sm"><Plus /> Thêm guide / tài xế</Button>}
      title={r ? `Sửa: ${r.name}` : "Thêm guide / tài xế"}
      action={saveResource.bind(null, r?.id)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Loại" htmlFor="kind">
            <NativeSelect id="kind" name="kind" defaultValue={r?.kind ?? "GUIDE"}>
              {RESOURCE_KINDS.map((k) => <option key={k} value={k}>{RESOURCE_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Họ tên *" htmlFor="name" error={e.name}><Input id="name" name="name" defaultValue={r?.name} /></Field>
          <Field label="Điện thoại / Zalo" htmlFor="phone"><Input id="phone" name="phone" defaultValue={r?.phone} /></Field>
          <Field label="Vùng" htmlFor="region">
            <NativeSelect id="region" name="region" defaultValue={r?.region ?? ""}>
              <option value="">—</option>
              {REGIONS.map((x) => <option key={x} value={x}>{REGION_LABEL[x]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Ngôn ngữ (guide)" htmlFor="languages"><Input id="languages" name="languages" defaultValue={r?.languages} placeholder="English, French" /></Field>
          <Field label="Xe / biển số (tài xế)" htmlFor="vehicle"><Input id="vehicle" name="vehicle" defaultValue={r?.vehicle} placeholder="Ford Transit 16 chỗ · 29B-123.45" /></Field>
          <Field label="Giá / ngày (VND)" htmlFor="dailyRate" error={e.dailyRate}><NumField id="dailyRate" name="dailyRate" defaultValue={r?.dailyRate} /></Field>
          <Field label="Ghi chú" htmlFor="note"><Input id="note" name="note" defaultValue={r?.note} /></Field>
          <div className="flex items-center gap-2"><Checkbox id="active" name="active" defaultChecked={r?.active ?? true} /><Label htmlFor="active">Đang cộng tác</Label></div>
        </>
      )}
    </ActionDialog>
  );
}

type AState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; warning?: string };

/** Phân công guide / tài xế: danh sách ghi rõ ai đang bận trong khoảng ngày đã chọn */
export function AssignDialog({ bookingId, start, end, resources, assignments, codes, guideLines, openGuideLines, onAssigned }: { bookingId: string; start: string; end: string; resources: Resource[]; assignments: Assignment[]; codes: Record<string, string>; /** Guide đã có dòng dịch vụ ở phiếu (id) → không đề nghị thêm; undefined = không có phần này */ guideLines?: string[]; openGuideLines?: number; onAssigned?: () => void }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setKey((k) => k + 1); }}>
      <DialogTrigger asChild><Button size="sm"><UserPlus /> Phân công</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Phân công guide / tài xế</DialogTitle>
          <DialogDescription>Người đang bận trùng ngày được ghi chú “bận”. Vẫn lưu được nếu cố ý (vd. 2 đoàn ghép) — app sẽ cảnh báo.</DialogDescription>
        </DialogHeader>
        <AssignForm key={key} bookingId={bookingId} start={start} end={end} resources={resources} assignments={assignments} codes={codes} guideLines={guideLines} openGuideLines={openGuideLines} onDone={() => { setOpen(false); onAssigned?.(); }} />
      </DialogContent>
    </Dialog>
  );
}

function AssignForm({ bookingId, start, end, resources, assignments, codes, guideLines, openGuideLines, onDone }: { bookingId: string; start: string; end: string; resources: Resource[]; assignments: Assignment[]; codes: Record<string, string>; guideLines?: string[]; openGuideLines?: number; onDone: () => void }) {
  const [state, action, pending] = useActionState<AState, FormData>(guard(assignResource.bind(null, bookingId)), {});
  const [from, setFrom] = useState(start);
  const [to, setTo] = useState(end);
  const [kind, setKind] = useState<(typeof RESOURCE_KINDS)[number]>(RESOURCE_KINDS[0]);
  const [who, setWho] = useState("");
  const [rate, setRate] = useState("");
  useEffect(() => {
    if (!state.ok) return;
    if (state.warning) toast.warning(state.warning, { duration: 8000 });
    else toast.success("Đã phân công");
    onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const e = state.fieldErrors ?? {};
  const busyWhere = (rid: string) =>
    [...new Set(assignments.filter((a) => a.resourceId === rid && a.bookingId !== bookingId && a.dateFrom <= to && from <= a.dateTo).map((a) => codes[a.bookingId] ?? "?"))].join(", ");
  return (
    <form onSubmit={keepValues(action)} className="grid gap-4 sm:grid-cols-2">
      <Field label="Loại" htmlFor="resourceKind">
        <NativeSelect id="resourceKind" value={kind} onChange={(ev) => { setKind(ev.target.value as (typeof RESOURCE_KINDS)[number]); setWho(""); }}>
          {RESOURCE_KINDS.map((k) => <option key={k} value={k}>{RESOURCE_KIND_LABEL[k]}</option>)}
        </NativeSelect>
      </Field>
      <Field label={`${RESOURCE_KIND_LABEL[kind]} *`} htmlFor="resourceId" error={e.resourceId}>
        <NativeSelect id="resourceId" name="resourceId" value={who} key={kind} onChange={(ev) => { setWho(ev.target.value); setRate(String(resources.find((r) => r.id === ev.target.value)?.dailyRate ?? "")); }}>
          <option value="" disabled>— Chọn —</option>
          {/* Người rảnh lên trước, người bận trùng ngày xuống cuối */}
          {resources
            .filter((r) => r.kind === kind && r.active)
            .map((r) => ({ r, free: isAvailable(r.id, from, to, assignments, bookingId) }))
            .sort((x, y) => Number(y.free) - Number(x.free) || x.r.name.localeCompare(y.r.name))
            .map(({ r, free }) => (
              <option key={r.id} value={r.id}>{r.name}{r.languages ? ` · ${r.languages}` : ""}{r.vehicle ? ` · ${r.vehicle}` : ""}{free ? "" : ` — bận: ${busyWhere(r.id)}`}</option>
            ))}
        </NativeSelect>
      </Field>
      <Field label="Từ ngày" htmlFor="dateFrom" error={e.dateFrom}><Input id="dateFrom" name="dateFrom" type="date" value={from} onChange={(ev) => setFrom(ev.target.value)} /></Field>
      <Field label="Đến ngày" htmlFor="dateTo" error={e.dateTo}><Input id="dateTo" name="dateTo" type="date" value={to} onChange={(ev) => setTo(ev.target.value)} /></Field>
      <Field label="Ghi chú" htmlFor="note" className="sm:col-span-2"><Input id="note" name="note" placeholder="Đón sân bay 14:30, cầm bảng tên…" /></Field>
      {kind === "GUIDE" && who && guideLines && !guideLines.includes(who) && (
        <div className="grid gap-3 rounded-md border p-3 sm:col-span-2 sm:grid-cols-2 sm:items-end">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="addService" defaultChecked={!openGuideLines} className="size-4 accent-primary" /> Thêm dòng Guide vào phiếu để trả tiền</label>
          <Field label="Công / ngày" htmlFor="rate"><MoneyInput id="rate" name="rate" value={rate} onChange={setRate} placeholder="0" /></Field>
          {!!openGuideLines && <p className="text-xs text-amber-700 sm:col-span-2">Phiếu đã có {openGuideLines} dòng Guide chưa gắn người. Gắn guide vào dòng đó (bấm cột NCC) thay vì thêm dòng mới, nếu không chi phí bị tính 2 lần.</p>}
        </div>
      )}
      {state.error && <p className="text-sm text-destructive sm:col-span-2">{state.error}</p>}
      <DialogFooter className="sm:col-span-2"><Button type="submit" disabled={pending}>{pending ? "Đang lưu…" : "Phân công"}</Button></DialogFooter>
    </form>
  );
}

export function RemoveAssignmentButton({ bookingId, id }: { bookingId: string; id: string }) {
  const [pending, start] = useRun();
  return (
    <Button variant="ghost" size="icon" className="size-7" aria-label="Bỏ phân công" disabled={pending} onClick={() => confirmDialog("Bỏ phân công người này?", "Bỏ phân công").then((ok) => { if (ok) start(async () => { const r = await removeAssignment(bookingId, id); if (r.error) toast.error(r.error); }); })}>
      <X className="size-3.5" />
    </Button>
  );
}

/** Dời cả tour sang ngày đến mới */
export function ShiftTourDialog({ bookingId, start }: { bookingId: string; start: string }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><CalendarClock /> Dời ngày tour</Button>}
      title="Dời ngày tour"
      info="Giữ số ngày. Dịch vụ, giữ chỗ, hạn cọc NCC, phân công, chương trình chính và hạn thanh toán dời theo; dịch vụ đã gửi / đã đặt về Chưa đặt để xác nhận lại với NCC. Sales được báo."
      action={shiftTour.bind(null, bookingId)}
      submitLabel="Dời ngày"
      successMessage="Đã dời ngày tour"
    >
      {(e) => (
        <>
          <Field label="Ngày đến mới" htmlFor="newStart" error={e.newStart}>
            <Input id="newStart" name="newStart" type="date" defaultValue={start} />
          </Field>
          <ChangeImpact load={previewShift.bind(null, bookingId)} />
        </>
      )}
    </ActionDialog>
  );
}
