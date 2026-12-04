"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { deleteServiceRequest, saveServiceRequest } from "@/app/actions/trip-info";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import { SERVICE_REQUEST_CATEGORIES } from "@/lib/domain/ops";
import type { OpsService, ServiceCategory } from "@/lib/domain/types";

type ReqCategory = (typeof SERVICE_REQUEST_CATEGORIES)[number];

/** Gợi ý theo loại (giống Booking Form trên sheet) */
const HINT: Record<ReqCategory, { description: string; detail: string; detailHint: string; date: string }> = {
  HOTEL: { description: "Tên khách sạn / tàu (vd. Monregency, Lan Ha cruise)", detail: "Số phòng + hạng phòng", detailHint: "vd. Deluxe — 2 DBL + 2 TWN", date: "Check-in" },
  TRANSPORT: { description: "Nội dung (vd. Đón bay Hà Nội, Hạ Long 1 ngày)", detail: "Số xe · loại xe · guide", detailHint: "vd. 1 xe 29 chỗ, có guide", date: "Ngày" },
  GUIDE: { description: "Guide cho chặng nào (vd. Guide tiếng Anh Hà Nội)", detail: "Số ngày / ngôn ngữ", detailHint: "vd. 2 ngày, tiếng Pháp", date: "Ngày bắt đầu" },
  JOIN_TOUR: { description: "Tour ghép (vd. Hạ Long 1 ngày 3 sao)", detail: "Số khách · điểm đón / trả", detailHint: "vd. 2 khách, đón KS phố cổ, trả sân bay", date: "Ngày" },
  FLIGHT: { description: "Vé cần đặt (vd. Vé nội địa HAN–DAD, tàu đêm Lào Cai)", detail: "Chặng · giờ mong muốn · hạng", detailHint: "vd. HAN–DAD chiều, phổ thông", date: "Ngày" },
  TICKET: { description: "Vé thắng cảnh cần lưu ý (vd. Cáp treo Fansipan 2 chiều)", detail: "Số khách / loại vé", detailHint: "vd. 4 NL, khứ hồi", date: "Ngày" },
  OTHER: { description: "Nội dung", detail: "Chi tiết", detailHint: "", date: "Ngày" },
};

export function ServiceRequestDialog({ bookingId, s, start, end, regions }: { bookingId: string; s?: OpsService; start: string; end: string; regions: string[] }) {
  const [cat, setCat] = useState<ReqCategory>(((s?.category as ReqCategory) ?? "HOTEL"));
  const h = HINT[cat] ?? HINT.OTHER;
  return (
    <ActionDialog
      trigger={s ? <Button variant="ghost" size="icon" className="size-7" aria-label={`Sửa yêu cầu ${s.description}`}><Pencil className="size-3.5" /></Button> : <Button size="sm"><Plus /> Thêm yêu cầu</Button>}
      title={s ? "Sửa yêu cầu dịch vụ" : "Thêm yêu cầu dịch vụ"}
      description="Ghi điều hành cần đặt gì. Nhà cung cấp, giá và tình trạng do điều hành điền."
      action={saveServiceRequest.bind(null, bookingId, s?.id ?? null)}
      successMessage={s ? "Đã lưu" : "Đã thêm yêu cầu"}
      formClassName="sm:grid-cols-2"
      className="sm:max-w-2xl"
    >
      {(e) => (
        <>
          <Field label="Loại *" htmlFor="category" error={e.category}>
            <NativeSelect id="category" name="category" value={cat} onChange={(ev) => setCat(ev.target.value as ReqCategory)}>
              {SERVICE_REQUEST_CATEGORIES.map((c) => <option key={c} value={c}>{SERVICE_CATEGORY_LABEL[c as ServiceCategory]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Vùng" htmlFor="region">
            <Input id="region" name="region" defaultValue={s?.region} list="regions" autoComplete="off" />
          </Field>
          <datalist id="regions">{regions.map((r) => <option key={r} value={r} />)}</datalist>
          <Field label="Nội dung *" htmlFor="description" error={e.description} className="sm:col-span-2">
            <Input id="description" name="description" defaultValue={s?.description} placeholder={h.description} required />
          </Field>
          <Field label={h.date} htmlFor="date" error={e.date}><Input id="date" name="date" type="date" min={start} max={end} defaultValue={s?.date} /></Field>
          {cat === "HOTEL" ? (
            <Field label="Check-out" htmlFor="checkOut" error={e.checkOut}><Input id="checkOut" name="checkOut" type="date" min={start} defaultValue={s?.checkOut} /></Field>
          ) : (
            <input type="hidden" name="checkOut" value="" />
          )}
          <Field label={h.detail} htmlFor="detail" className="sm:col-span-2" hint={h.detailHint || undefined}>
            <Input id="detail" name="detail" defaultValue={s?.detail} />
          </Field>
          <Field label="Ghi chú cho điều hành" htmlFor="note" className="sm:col-span-2">
            <Textarea id="note" name="note" rows={2} defaultValue={s?.note} placeholder="Yêu cầu của khách, hạng mong muốn, lưu ý giá…" />
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteServiceRequestButton({ bookingId, serviceId, description }: { bookingId: string; serviceId: string; description: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost" size="icon" className="size-7" aria-label={`Bỏ yêu cầu ${description}`} disabled={pending}
      onClick={() => confirm(`Bỏ yêu cầu “${description}”?`) && start(async () => { const r = await deleteServiceRequest(bookingId, serviceId); if (r.error) toast.error(r.error); })}
    >
      <Trash2 className="size-3.5" />
    </Button>
  );
}
