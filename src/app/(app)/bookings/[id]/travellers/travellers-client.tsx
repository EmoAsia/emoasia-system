"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { NationalitySelect } from "@/components/nationality-select";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ClipboardPaste, Pencil, Plane, Plus, Trash2 } from "lucide-react";
import { addTraveller, addTravellers, deleteTraveller, updateGuestInfo, updateTraveller } from "@/app/actions/bookings";
import { deleteFlight, saveFlight } from "@/app/actions/trip-info";
import { ActionDialog } from "@/components/action-dialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { InfoTip } from "@/components/info-tip";
import { Seg } from "@/components/lean";
import { fmtDate } from "@/lib/domain/dates";
import { parseTravellers, samePerson, type DateOrder } from "@/lib/domain/traveller-paste";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { FLIGHT_BOOKED_BY, FLIGHT_BOOKED_BY_LABEL, FLIGHT_DIRECTIONS, FLIGHT_DIRECTION_LABEL, VN_AIRPORTS, type Flight } from "@/lib/domain/flights";
import { VISA_STATUSES, VISA_STATUS_LABEL, type Booking, type Traveller } from "@/lib/domain/types";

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
          <Field label="Họ tên *" htmlFor="name" error={e.name} className="sm:col-span-2"><Input id="name" name="name" defaultValue={t?.name} /></Field>
          <Field label="Giới tính" htmlFor="sex">
            <NativeSelect id="sex" name="sex" defaultValue={t?.sex ?? ""}><option value="">—</option><option value="F">Nữ</option><option value="M">Nam</option></NativeSelect>
          </Field>
          <Field label="Ngày sinh" htmlFor="dob" info="Trẻ em: cần cho giá phòng / vé"><Input id="dob" name="dob" type="date" defaultValue={t?.dob} /></Field>
          <Field label="Số hộ chiếu" htmlFor="passportNo"><Input id="passportNo" name="passportNo" defaultValue={t?.passportNo} /></Field>
          <Field label="Ngày cấp hộ chiếu" htmlFor="passportIssued"><Input id="passportIssued" name="passportIssued" type="date" defaultValue={t?.passportIssued} /></Field>
          <Field label="Hết hạn hộ chiếu" htmlFor="passportExpiry" info="Phải còn ≥ 6 tháng tính từ ngày đến"><Input id="passportExpiry" name="passportExpiry" type="date" defaultValue={t?.passportExpiry} /></Field>
          <Field label="Quốc tịch" htmlFor="nationality" error={e.nationality}><NationalitySelect id="nationality" defaultValue={t?.nationality} /></Field>
          <Field label="Ghi chú" htmlFor="note"><Input id="note" name="note" defaultValue={t?.note} placeholder="Tour leader, sinh nhật, dị ứng…" /></Field>
          <Field label="Phòng" htmlFor="room" info="Khách cùng phòng ghi giống nhau, vd. R1 DBL"><Input id="room" name="room" defaultValue={t?.room} /></Field>
          <Field label="Visa" htmlFor="visaStatus">
            <NativeSelect id="visaStatus" name="visaStatus" defaultValue={t?.visaStatus ?? ""}>
              <option value="">Chưa rõ</option>
              {VISA_STATUSES.map((v) => <option key={v} value={v}>{VISA_STATUS_LABEL[v]}</option>)}
            </NativeSelect>
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteTravellerButton({ bookingId, travellerId, name }: { bookingId: string; travellerId: string; name: string }) {
  const [pending, start] = useRun();
  return (
    <Button variant="ghost" size="icon" className="size-7 print:hidden" aria-label={`Xoá ${name}`} disabled={pending} onClick={() => confirmDialog(`Xoá ${name} khỏi danh sách đoàn?`, "Xoá").then((ok) => { if (ok) start(() => deleteTraveller(bookingId, travellerId)); })}>
      <Trash2 className="size-3.5" />
    </Button>
  );
}

/** Ghi chú chuyến bay / visa, ăn uống, lưu ý khác — sales lấy từ khách, điều hành dùng để đặt dịch vụ; sửa thì bên kia được báo */
export function GuestInfoDialog({ b }: { b: Pick<Booking, "id" | "flightsInfo" | "visaInfo" | "dietary" | "otherNotes"> }) {
  return (
    <ActionDialog trigger={<Button variant="outline" size="sm"><Pencil /> Sửa</Button>} title="Ăn uống · Lưu ý · Ghi chú" action={updateGuestInfo.bind(null, b.id)} className="sm:max-w-2xl">
      {() => (
        <>
          <Field label="Ăn uống, dị ứng, sức khoẻ" htmlFor="dietary"><Textarea id="dietary" name="dietary" rows={2} defaultValue={b.dietary} /></Field>
          <Field label="Lưu ý khác" htmlFor="otherNotes" info="Sinh nhật, kỷ niệm, khách lớn tuổi / đi lại khó khăn, yêu cầu đặc biệt…"><Textarea id="otherNotes" name="otherNotes" rows={3} defaultValue={b.otherNotes} /></Field>
          <Field label="Ghi chú chuyến bay" htmlFor="flightsInfo" info="Chỉ ghi chú thêm (hành lý, PNR chung…) — từng chuyến nhập ở mục Chuyến bay"><Textarea id="flightsInfo" name="flightsInfo" rows={2} defaultValue={b.flightsInfo} /></Field>
          <Field label="Ghi chú visa" htmlFor="visaInfo" info="Visa từng khách chọn trong danh sách đoàn"><Textarea id="visaInfo" name="visaInfo" rows={2} defaultValue={b.visaInfo} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

/** Thêm / sửa 1 chuyến bay. Giờ địa phương tại từng sân bay, đúng như trên vé. */
export function FlightDialog({ bookingId, travellers, f }: { bookingId: string; travellers: Pick<Traveller, "id" | "name">[]; f?: Flight }) {
  const on = (id: string) => !f || f.travellerIds.length === 0 || f.travellerIds.includes(id);
  return (
    <ActionDialog
      trigger={f ? <Button variant="ghost" size="icon" className="size-7 print:hidden" aria-label={`Sửa chuyến ${f.flightNo}`}><Pencil className="size-3.5" /></Button> : <Button variant="outline" size="sm"><Plane /> Thêm chuyến bay</Button>}
      title={f ? `Sửa chuyến bay ${f.flightNo}` : "Thêm chuyến bay"}
      info="Nhập đúng như trên vé: mã chuyến, sân bay, ngày giờ địa phương — dùng để sắp đón tiễn và nhắc việc."
      action={saveFlight.bind(null, bookingId, f?.id ?? null)}
      successMessage={f ? "Đã lưu" : "Đã thêm chuyến bay"}
      formClassName="sm:grid-cols-2"
      className="sm:max-w-2xl"
    >
      {(e) => (
        <>
          <Field label="Loại chuyến *" htmlFor="direction" error={e.direction}>
            <NativeSelect id="direction" name="direction" defaultValue={f?.direction ?? "ARRIVAL"}>
              {FLIGHT_DIRECTIONS.map((x) => <option key={x} value={x}>{FLIGHT_DIRECTION_LABEL[x]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Mã chuyến bay *" htmlFor="flightNo" error={e.flightNo} info="vd. VN123, PR593, VJ1234">
            <Input id="flightNo" name="flightNo" defaultValue={f?.flightNo} autoComplete="off" className="font-mono uppercase" required />
          </Field>
          <Field label="Sân bay đi *" htmlFor="depAirport" error={e.depAirport} info="Mã 3 chữ cái (SYD, HAN…)">
            <Input id="depAirport" name="depAirport" defaultValue={f?.depAirport} list="airports" maxLength={3} autoComplete="off" className="font-mono uppercase" required />
          </Field>
          <Field label="Sân bay đến *" htmlFor="arrAirport" error={e.arrAirport}>
            <Input id="arrAirport" name="arrAirport" defaultValue={f?.arrAirport} list="airports" maxLength={3} autoComplete="off" className="font-mono uppercase" required />
          </Field>
          <datalist id="airports">{VN_AIRPORTS.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</datalist>
          <Field label="Ngày cất cánh *" htmlFor="depDate" error={e.depDate}><Input id="depDate" name="depDate" type="date" defaultValue={f?.depDate} required /></Field>
          <Field label="Giờ cất cánh *" htmlFor="depTime" error={e.depTime} info="Giờ địa phương sân bay đi"><Input id="depTime" name="depTime" type="time" defaultValue={f?.depTime} required /></Field>
          <Field label="Ngày hạ cánh *" htmlFor="arrDate" error={e.arrDate}><Input id="arrDate" name="arrDate" type="date" defaultValue={f?.arrDate} required /></Field>
          <Field label="Giờ hạ cánh *" htmlFor="arrTime" error={e.arrTime} info="Giờ địa phương sân bay đến"><Input id="arrTime" name="arrTime" type="time" defaultValue={f?.arrTime} required /></Field>
          <Field label="Ai đặt vé" htmlFor="bookedBy">
            <NativeSelect id="bookedBy" name="bookedBy" defaultValue={f?.bookedBy ?? "CUSTOMER"}>
              {FLIGHT_BOOKED_BY.map((x) => <option key={x} value={x}>{FLIGHT_BOOKED_BY_LABEL[x]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Mã đặt chỗ (PNR)" htmlFor="pnr"><Input id="pnr" name="pnr" defaultValue={f?.pnr} autoComplete="off" className="font-mono uppercase" /></Field>
          <fieldset className="grid gap-1.5 sm:col-span-2">
            <legend className="mb-1 text-sm font-medium">Hành khách</legend>
            {travellers.length === 0 ? (
              <p className="text-sm text-muted-foreground">Cả đoàn (chưa có danh sách khách — khách thêm sau tự tính vào chuyến này).</p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">Mặc định cả đoàn; bỏ chọn khách không bay chuyến này.</p>
                <div className="grid gap-1 sm:grid-cols-2">
                  {travellers.map((t) => (
                    <label key={t.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="travellerIds" value={t.id} defaultChecked={on(t.id)} className="size-4" /> {t.name}
                    </label>
                  ))}
                </div>
              </>
            )}
          </fieldset>
          <Field label="Ghi chú" htmlFor="flightNote" className="sm:col-span-2"><Input id="flightNote" name="note" defaultValue={f?.note} placeholder="Nối chuyến, hành lý quá cước, xe lăn…" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteFlightButton({ bookingId, flightId, flightNo }: { bookingId: string; flightId: string; flightNo: string }) {
  const [pending, start] = useRun();
  return (
    <Button variant="ghost" size="icon" className="size-7 print:hidden" aria-label={`Xoá chuyến ${flightNo}`} disabled={pending} onClick={() => confirmDialog(`Xoá chuyến bay ${flightNo}?`, "Xoá").then((ok) => { if (ok) start(() => deleteFlight(bookingId, flightId)); })}>
      <Trash2 className="size-3.5" />
    </Button>
  );
}

/** Dán danh sách khách từ Google Sheets / Excel → xem trước → thêm một lần */
export function PasteTravellersDialog({ bookingId, existing }: { bookingId: string; existing: Pick<Traveller, "name" | "passportNo">[] }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [pending, start] = useRun();
  const [order, setOrder] = useState<DateOrder>("DMY");
  const { rows, skipped, unclear, badDates, order: read } = useMemo(() => parseTravellers(text, new Date(), order), [text, order]);
  const dup = rows.map((r, i) => existing.some((x) => samePerson(r, x)) || rows.slice(0, i).some((x) => samePerson(r, x)));
  const count = dup.filter((x) => !x).length;
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setText(""); }}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><ClipboardPaste /> Dán danh sách</Button></DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader><DialogTitle className="flex items-center">Dán danh sách khách<InfoTip>Chọn các ô trên Google Sheets / Excel rồi dán vào đây, có hoặc không có dòng tiêu đề đều được. App tự nhận họ tên, giới tính, ngày sinh, hộ chiếu, quốc tịch, phòng.</InfoTip></DialogTitle></DialogHeader>
        <Textarea aria-label="Danh sách khách" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Họ tên\tGiới tính\tNgày sinh\tHộ chiếu\tNgày cấp\tHết hạn\tQuốc tịch"} className="max-h-48 font-mono text-xs whitespace-pre" />
        {unclear && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-amber-700">Ngày đọc được theo hai kiểu</span>
            <Seg label="Kiểu ngày" value={read} onChange={setOrder} options={[{ id: "DMY", label: "Ngày / Tháng" }, { id: "MDY", label: "Tháng / Ngày" }]} />
          </div>
        )}
        {rows.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="bg-muted/60 text-left text-muted-foreground"><tr>{["#", "Họ tên", "GT", "Ngày sinh", "Hộ chiếu", "Ngày cấp", "Hết hạn", "Quốc tịch", "Phòng", "Ghi chú"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className={dup[i] ? "border-t text-muted-foreground line-through" : "border-t"}>
                    <td className="px-2 py-1">{i + 1}</td><td className="px-2 py-1 font-medium">{r.name}</td><td className="px-2 py-1">{r.sex === "F" ? "Nữ" : r.sex === "M" ? "Nam" : ""}</td>
                    <td className="px-2 py-1">{fmtDate(r.dob)}</td><td className="px-2 py-1 font-mono">{r.passportNo}</td><td className="px-2 py-1">{fmtDate(r.passportIssued)}</td><td className="px-2 py-1">{fmtDate(r.passportExpiry)}</td>
                    <td className="px-2 py-1">{r.nationality}</td><td className="px-2 py-1">{r.room}</td><td className="max-w-48 truncate px-2 py-1" title={r.note}>{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {dup.some(Boolean) && <p className="text-sm text-amber-700">{dup.filter(Boolean).length} khách đã có trong danh sách, sẽ bỏ qua.</p>}
        {badDates > 0 && <p className="text-sm text-amber-700">{badDates} ô ngày không đọc được, đã chuyển vào Ghi chú.</p>}
        {skipped.length > 0 && <p className="text-sm text-amber-700">Không đọc được tên ở {skipped.length} dòng: {skipped.slice(0, 3).join(" | ")}</p>}
        <DialogFooter>
          <Button disabled={pending || count === 0} onClick={() => start(async () => {
            const r = await addTravellers(bookingId, rows);
            if (r.error) return void toast.error(r.error);
            toast.success(`Đã thêm ${r.added} khách`);
            setOpen(false);
            setText("");
          })}>{pending ? "Đang lưu…" : `Thêm ${count || ""} khách`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
