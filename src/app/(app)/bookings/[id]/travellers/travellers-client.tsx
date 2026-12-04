"use client";

import { useTransition } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { addTraveller, deleteTraveller, updateGuestInfo, updateTraveller } from "@/app/actions/bookings";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Booking, Traveller } from "@/lib/domain/types";

/** Thêm (không có `t`) hoặc sửa 1 khách trong danh sách đoàn */
export function TravellerDialog({ bookingId, t }: { bookingId: string; t?: Traveller }) {
  return (
    <ActionDialog
      trigger={t ? <Button variant="ghost" size="icon" className="size-7 print:hidden" aria-label={`Sửa ${t.name}`}><Pencil className="size-3.5" /></Button> : <Button variant="outline" size="sm"><Plus /> Thêm khách</Button>}
      title={t ? `Sửa khách ${t.name}` : "Thêm khách vào danh sách đoàn"}
      action={t ? updateTraveller.bind(null, bookingId, t.id) : addTraveller.bind(null, bookingId)}
      successMessage={t ? "Đã lưu" : "Đã thêm khách"}
      formClassName="sm:grid-cols-2"
      className="sm:max-w-xl"
    >
      {(e) => (
        <>
          <Field label="Họ tên (như hộ chiếu) *" htmlFor="name" error={e.name} className="sm:col-span-2"><Input id="name" name="name" defaultValue={t?.name} /></Field>
          <Field label="Giới tính" htmlFor="sex">
            <NativeSelect id="sex" name="sex" defaultValue={t?.sex ?? ""}><option value="">—</option><option value="F">Nữ</option><option value="M">Nam</option></NativeSelect>
          </Field>
          <Field label="Ngày sinh" htmlFor="dob" hint="Trẻ em: cần cho giá phòng / vé"><Input id="dob" name="dob" type="date" defaultValue={t?.dob} /></Field>
          <Field label="Số hộ chiếu" htmlFor="passportNo"><Input id="passportNo" name="passportNo" defaultValue={t?.passportNo} /></Field>
          <Field label="Hết hạn hộ chiếu" htmlFor="passportExpiry" hint="Phải còn ≥ 6 tháng tính từ ngày đến"><Input id="passportExpiry" name="passportExpiry" type="date" defaultValue={t?.passportExpiry} /></Field>
          <Field label="Quốc tịch" htmlFor="nationality"><Input id="nationality" name="nationality" defaultValue={t?.nationality} /></Field>
          <Field label="Ghi chú" htmlFor="note"><Input id="note" name="note" defaultValue={t?.note} placeholder="Tour leader, sinh nhật, dị ứng…" /></Field>
          <Field label="Phòng" htmlFor="room" hint="Khách cùng phòng ghi giống nhau, vd. R1 DBL"><Input id="room" name="room" defaultValue={t?.room} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteTravellerButton({ bookingId, travellerId, name }: { bookingId: string; travellerId: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <Button variant="ghost" size="icon" className="size-7 print:hidden" aria-label={`Xoá ${name}`} disabled={pending} onClick={() => confirm(`Xoá ${name} khỏi danh sách đoàn?`) && start(() => deleteTraveller(bookingId, travellerId))}>
      <Trash2 className="size-3.5" />
    </Button>
  );
}

/** Chuyến bay / visa / ăn uống — sales lấy từ khách, điều hành dùng để đặt dịch vụ; sửa thì bên kia được báo */
export function GuestInfoDialog({ b }: { b: Pick<Booking, "id" | "flightsInfo" | "visaInfo" | "dietary"> }) {
  return (
    <ActionDialog trigger={<Button variant="outline" size="sm"><Pencil /> Sửa</Button>} title="Chuyến bay · Visa · Ăn uống" action={updateGuestInfo.bind(null, b.id)} className="sm:max-w-2xl">
      {() => (
        <>
          <Field label="Chuyến bay (quốc tế + nội địa)" htmlFor="flightsInfo" hint="Số hiệu, chặng, giờ đến / giờ đi — để sắp đón tiễn"><Textarea id="flightsInfo" name="flightsInfo" rows={3} defaultValue={b.flightsInfo} placeholder="PR593 MNL 10:50 → HAN 13:15 08/12" /></Field>
          <Field label="Visa" htmlFor="visaInfo" hint="Khách tự làm e-visa / công ty làm / miễn visa"><Textarea id="visaInfo" name="visaInfo" rows={2} defaultValue={b.visaInfo} /></Field>
          <Field label="Ăn uống, dị ứng, sức khoẻ" htmlFor="dietary"><Textarea id="dietary" name="dietary" rows={2} defaultValue={b.dietary} /></Field>
        </>
      )}
    </ActionDialog>
  );
}
