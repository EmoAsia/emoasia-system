"use client";

import { RegionSelect } from "@/components/region-select";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MoreHorizontal, Send } from "lucide-react";
import { removeFormItem, restoreFormItem, saveFormItem, saveFormNote, sendFormUpdate } from "@/app/actions/booking-form";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import { REQUEST_UNIT, SERVICE_REQUEST_CATEGORIES, hotelNights, requestUnits } from "@/lib/domain/ops";
import type { ServiceCategory } from "@/lib/domain/types";
import type { FormSnap } from "@/lib/domain/booking-form";

type Item = Pick<FormSnap, "id" | "category" | "region" | "description" | "date" | "checkOut" | "startTime" | "quantity" | "detail" | "note">;

type ReqCategory = (typeof SERVICE_REQUEST_CATEGORIES)[number];

/** Gợi ý theo loại (giống Booking Form trên sheet) */
const HINT: Record<ReqCategory, { description: string; detail: string; detailHint: string; date: string }> = {
  HOTEL: { description: "Tên khách sạn / tàu (vd. Monregency, Lan Ha cruise)", detail: "Hạng phòng / loại giường", detailHint: "vd. Deluxe — 2 DBL + 2 TWN", date: "Check-in" },
  TRANSPORT: { description: "Nội dung (vd. Đón bay Hà Nội, Hạ Long 1 ngày)", detail: "Loại xe · guide", detailHint: "vd. xe 29 chỗ, có guide", date: "Ngày" },
  GUIDE: { description: "Guide cho chặng nào (vd. Guide tiếng Anh Hà Nội)", detail: "Ngôn ngữ / yêu cầu", detailHint: "vd. tiếng Pháp", date: "Ngày bắt đầu" },
  JOIN_TOUR: { description: "Tour ghép (vd. Hạ Long 1 ngày 3 sao)", detail: "Điểm đón / trả", detailHint: "vd. đón KS phố cổ, trả sân bay", date: "Ngày" },
  MEAL: { description: "Bữa ăn (vd. Ăn trưa nhà hàng ở Sapa)", detail: "Thực đơn / yêu cầu", detailHint: "vd. set menu, 1 khách ăn chay", date: "Ngày" },
  FLIGHT: { description: "Vé cần đặt (vd. Vé nội địa HAN–DAD, tàu đêm Lào Cai)", detail: "Chặng · giờ mong muốn · hạng", detailHint: "vd. HAN–DAD chiều, phổ thông", date: "Ngày" },
  TICKET: { description: "Vé thắng cảnh cần lưu ý (vd. Cáp treo Fansipan 2 chiều)", detail: "Loại vé", detailHint: "vd. người lớn, khứ hồi", date: "Ngày" },
  VISA: { description: "Visa / fast track (vd. E-visa, fast track Nội Bài)", detail: "Quốc tịch / chi tiết", detailHint: "vd. 3 khách, nhập cảnh Nội Bài", date: "Ngày" },
  OTHER: { description: "Nội dung", detail: "Chi tiết", detailHint: "", date: "Ngày" },
};

export interface ItemDialogProps { bookingId: string; start: string; end: string; regions: string[]; /** Số khách của booking (mặc định cho tour ghép / vé) */ pax: number }

/** Thêm / sửa 1 dòng Booking form (dòng nháp — điều hành nhận khi Gửi cập nhật) */
export function FormItemDialog({ bookingId, s, start, end, regions, pax, trigger, open, onOpenChange }: ItemDialogProps & { s?: Item; trigger?: React.ReactElement | null; open?: boolean; onOpenChange?: (o: boolean) => void }) {
  return (
    <ActionDialog
      trigger={trigger === null ? undefined : trigger ?? <Button size="sm" variant="ghost" className="text-primary">+ Thêm dịch vụ</Button>}
      open={open}
      onOpenChange={onOpenChange}
      title={s ? "Sửa dòng Booking form" : "Thêm dịch vụ"}
      info="Ghi điều hành cần đặt gì (không có giá). Nhà cung cấp, giá và tình trạng do điều hành điền ở Phiếu điều tour."
      action={saveFormItem.bind(null, bookingId, s?.id ?? null)}
      successMessage={s ? "Đã lưu" : "Đã thêm"}
      formClassName="sm:grid-cols-2"
      className="sm:max-w-2xl"
    >
      {(e) => <RequestFields e={e} s={s} start={start} end={end} regions={regions} pax={pax} />}
    </ActionDialog>
  );
}

/** Ô nhập của form yêu cầu (nằm trong dialog → mỗi lần mở là form mới) */
function RequestFields({ e, s, start, end, regions, pax }: { e: Record<string, string | undefined>; s?: Item; start: string; end: string; regions: string[]; pax: number }) {
  const [cat, setCat] = useState<ReqCategory>(((s?.category as ReqCategory) ?? "HOTEL"));
  const h = HINT[cat] ?? HINT.OTHER;
  const unit = REQUEST_UNIT[cat] ?? REQUEST_UNIT.OTHER;
  const [date, setDate] = useState(s?.date ?? "");
  const [checkOut, setCheckOut] = useState(s?.checkOut ?? "");
  // Số lượng: sửa → tính ngược từ dòng; thêm mới → theo loại (tour ghép / vé = số khách booking), đổi loại thì đổi theo nếu chưa sửa tay
  const [units, setUnits] = useState(() => String(s ? requestUnits(s.category, s.quantity, s.date, s.checkOut) : unit.perPax ? pax : 1));
  const [unitsTouched, setUnitsTouched] = useState(!!s);
  const pickCat = (c: ReqCategory) => {
    setCat(c);
    if (!unitsTouched) setUnits(String((REQUEST_UNIT[c] ?? REQUEST_UNIT.OTHER).perPax ? pax : 1));
  };
  const nights = hotelNights(date || undefined, checkOut || undefined);
  return (
    <>
          <Field label="Loại *" htmlFor="category" error={e.category}>
            <NativeSelect id="category" name="category" value={cat} onChange={(ev) => pickCat(ev.target.value as ReqCategory)}>
              {SERVICE_REQUEST_CATEGORIES.map((c) => <option key={c} value={c}>{SERVICE_CATEGORY_LABEL[c as ServiceCategory]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Vùng" htmlFor="region">
            <RegionSelect regions={regions} defaultValue={s?.region} />
          </Field>
          <Field label="Nội dung *" htmlFor="description" error={e.description} className="sm:col-span-2">
            <Input id="description" name="description" defaultValue={s?.description} placeholder={h.description} required />
          </Field>
          <Field label={h.date} htmlFor="date" error={e.date}><Input id="date" name="date" type="date" min={start} max={end} value={date} onChange={(ev) => setDate(ev.target.value)} /></Field>
          {cat === "HOTEL" ? (
            <Field label="Check-out" htmlFor="checkOut" error={e.checkOut}><Input id="checkOut" name="checkOut" type="date" min={start} value={checkOut} onChange={(ev) => setCheckOut(ev.target.value)} /></Field>
          ) : (
            <>
              <input type="hidden" name="checkOut" value="" />
              <Field label="Giờ" htmlFor="startTime" error={e.startTime}><Input id="startTime" name="startTime" inputMode="numeric" autoComplete="off" placeholder="08:30" defaultValue={s?.startTime} /></Field>
            </>
          )}
          <Field
            label={unit.label}
            htmlFor="units"
            error={e.units}
            hint={cat === "HOTEL" ? `Điều hành nhận số lượng = ${Number(units) || 1} phòng × ${nights} đêm = ${(Number(units) || 1) * nights}${checkOut ? "" : " (chưa có check-out — tính 1 đêm)"}` : unit.perPax ? `Booking có ${pax} khách` : undefined}
          >
            <Input id="units" name="units" inputMode="numeric" value={units} onChange={(ev) => { setUnitsTouched(true); setUnits(ev.target.value.replace(/\D/g, "")); }} />
          </Field>
          <Field label={h.detail} htmlFor="detail" hint={h.detailHint || undefined}>
            <Input id="detail" name="detail" defaultValue={s?.detail} />
          </Field>
          <Field label="Ghi chú cho điều hành" htmlFor="note" className="sm:col-span-2">
            <Textarea id="note" name="note" rows={2} defaultValue={s?.note} placeholder="Yêu cầu của khách, hạng mong muốn, lưu ý giá…" />
          </Field>
    </>
  );
}

/** ··· của dòng: Sửa · Bỏ / Lấy lại */
export function FormRowMenu({ dialog, s, removed }: { dialog: ItemDialogProps; s: Item; removed?: boolean }) {
  const [pending, start] = useRun();
  const [edit, setEdit] = useState(false);
  const run = (fn: () => Promise<{ error?: string }>) => start(async () => { const r = await fn(); if (r.error) toast.error(r.error); });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-7" aria-label={`Thao tác: ${s.description}`} disabled={pending}><MoreHorizontal className="size-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {removed ? (
            <DropdownMenuItem onSelect={() => run(() => restoreFormItem(dialog.bookingId, s.id))}>Lấy lại dòng</DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem onSelect={() => setEdit(true)}>Sửa</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => run(() => removeFormItem(dialog.bookingId, s.id))}>Bỏ dòng</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {edit && <FormItemDialog {...dialog} s={s} trigger={null} open={edit} onOpenChange={setEdit} />}
    </>
  );
}

/** Gửi cập nhật vN cho điều hành */
export function SendUpdateButton({ bookingId, next, disabled }: { bookingId: string; next: number; disabled?: boolean }) {
  const [pending, start] = useRun();
  const router = useRouter();
  return (
    <Button
      size="sm" disabled={disabled || pending}
      onClick={() => start(async () => {
        const r = await sendFormUpdate(bookingId);
        if (r.error) toast.error(r.error);
        else { toast.success(`Đã gửi v${r.version} cho điều hành`); router.refresh(); }
      })}
    >
      <Send /> Gửi cập nhật v{next}
    </Button>
  );
}

/** Ghi chú chung cho điều hành — tự lưu khi rời ô */
export function FormNoteBox({ bookingId, value, disabled }: { bookingId: string; value?: string; disabled?: boolean }) {
  const [v, setV] = useState(value ?? "");
  const [saved, setSaved] = useState(value ?? "");
  const [pending, start] = useRun();
  return (
    <div className="space-y-1.5 rounded-xl border bg-card p-4">
      <label htmlFor="form-note" className="text-sm font-medium">Ghi chú chung cho điều hành</label>
      <Textarea
        id="form-note" rows={3} value={v} disabled={disabled} onChange={(e) => setV(e.target.value)}
        placeholder="Yêu cầu chung của đoàn, lưu ý đặc biệt…"
        onBlur={() => v.trim() !== saved.trim() && start(async () => { const r = await saveFormNote(bookingId, v); if (r.error) toast.error(r.error); else setSaved(v); })}
      />
      {pending && <p className="text-xs text-muted-foreground">Đang lưu…</p>}
    </div>
  );
}
