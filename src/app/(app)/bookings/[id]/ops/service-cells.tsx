"use client";

import type { CancelFee } from "@/lib/domain/cancel-policy";
import { useId, useRef, useState } from "react";
import { ChevronDown, MessageSquarePlus } from "lucide-react";
import { toast } from "sonner";
import { patchServices } from "@/app/actions/bookings";
import { pillCls, type PillTone } from "@/components/lean";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { formatThousands } from "@/lib/domain/money-text";
import { SERVICE_STATUSES, type ServiceStatus } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import { SupplierPicker } from "@/components/supplier-picker";
import { useRun } from "@/components/use-run";
import { SERVICE_SUPPLIER_TYPES } from "@/lib/domain/suppliers";
import type { ServiceCategory } from "@/lib/domain/types";
import { saveOpsTodo } from "@/app/actions/bookings";
import { CancelServiceDialog } from "./pending-client";
import { useOpsCatalog } from "./service-form";

/** Sửa ngay trên bảng dịch vụ của phiếu điều tour — mỗi ô tự lưu khi rời ô / Enter; Esc trả về giá trị cũ. */

type Patch = Parameters<typeof patchServices>[2];
type Ref = { bookingId: string; serviceId: string; label: string };

function useSave({ bookingId, serviceId }: Ref) {
  const [pending, start] = useRun();
  const save = (patch: Patch, onFail?: () => void, onOk?: () => void) =>
    start(async () => {
      const r = await patchServices(bookingId, [serviceId], patch);
      const err = r.error ?? (r.skipped?.length ? `Chưa đổi được: ${r.skipped[0]}` : undefined);
      if (err) { toast.error(err); onFail?.(); } else { if (r.notice) toast.warning(r.notice); onOk?.(); }
    });
  return { pending, save };
}

type NumField = "quantity" | "unitPrice" | "rooms";
const NUM_LABEL: Record<NumField, string> = { quantity: "Số lượng", unitPrice: "Đơn giá", rooms: "Số phòng" };
const text = (field: NumField, v: number) => (field === "unitPrice" ? formatThousands(String(Math.round(v))) : String(v).replace(".", ","));

/** SL / đơn giá: ô nhập phẳng trong bảng; Enter xuống ô cùng cột ở dòng dưới */
export function NumberCell({ field, value, className, ...ref }: Ref & { field: NumField; value: number; className?: string }) {
  const { pending, save } = useSave(ref);
  const shown = text(field, value);
  const [v, setV] = useState(shown);
  const [seen, setSeen] = useState(shown);
  const skip = useRef(false);
  // Giá trị mới từ server (sửa ở hộp thoại, người khác sửa) → hiện lại
  if (seen !== shown) { setSeen(shown); setV(shown); }
  const commit = () => {
    if (skip.current) { skip.current = false; return; }
    if (v.trim() === shown) return;
    const n = field === "unitPrice" ? Number(v.replace(/\D/g, "")) : Number(v.trim().replace(",", "."));
    if (!v.trim() || !Number.isFinite(n) || n < 0) { toast.error(`${NUM_LABEL[field]} không hợp lệ`); setV(shown); return; }
    if (n === value) { setV(shown); return; }
    save({ [field]: n }, () => setV(shown));
  };
  return (
    <>
      <input
        data-cell={field === "unitPrice" ? "unitPrice" : "quantity"}
        aria-label={`${NUM_LABEL[field]} · ${ref.label}`}
        inputMode={field === "unitPrice" ? "numeric" : "decimal"}
        autoComplete="off"
        value={v}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setV(field === "unitPrice" ? formatThousands(e.target.value) : e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Escape") { skip.current = true; setV(shown); e.currentTarget.blur(); }
          if (e.key === "Enter") {
            e.preventDefault();
            const cells = [...document.querySelectorAll<HTMLInputElement>(`input[data-cell="${e.currentTarget.dataset.cell}"]`)].filter((x) => x.offsetParent !== null);
            const next = cells[cells.indexOf(e.currentTarget) + 1];
            if (next) next.focus(); else e.currentTarget.blur();
          }
        }}
        className={cn(
          "h-7 rounded border border-transparent bg-transparent px-1 text-right tabular-nums outline-none hover:border-input focus:border-ring focus:bg-card focus:ring-2 focus:ring-ring/30 print:hidden",
          field === "unitPrice" ? "w-24" : "w-12", pending && "opacity-50", className,
        )}
      />
      <span className="hidden print:inline">{shown}</span>
    </>
  );
}

/** Ghi chú dưới tên dịch vụ: bấm để sửa; dòng chưa có thì hiện nút khi rê chuột */
export function NoteCell({ value, editable, ...ref }: Ref & { value?: string; editable: boolean }) {
  const { pending, save } = useSave(ref);
  const [edit, setEdit] = useState(false);
  const skip = useRef(false);
  if (!editable) return value ? <div className="text-xs whitespace-pre-line text-foreground/80">{value}</div> : null;
  if (edit)
    return (
      <textarea
        autoFocus
        rows={2}
        maxLength={2000}
        aria-label={`Ghi chú · ${ref.label}`}
        defaultValue={value}
        className="mt-1 block w-full min-w-56 rounded border border-ring bg-card px-1.5 py-1 text-xs outline-none focus:ring-2 focus:ring-ring/30"
        onKeyDown={(e) => {
          if (e.key === "Escape") { skip.current = true; setEdit(false); }
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); }
        }}
        onBlur={(e) => {
          if (skip.current) { skip.current = false; return; }
          const n = e.target.value.trim();
          if (n === (value ?? "").trim()) return setEdit(false);
          save({ note: n }, undefined, () => setEdit(false));
        }}
        disabled={pending}
      />
    );
  return value ? (
    <button type="button" aria-label={`Sửa ghi chú · ${ref.label}`} onClick={() => setEdit(true)} className="block max-w-full rounded text-left text-xs whitespace-pre-line text-foreground/80 hover:bg-muted">{value}</button>
  ) : (
    <button type="button" aria-label={`Thêm ghi chú · ${ref.label}`} onClick={() => setEdit(true)} className="ml-1 inline-flex items-center gap-1 align-bottom text-xs text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:text-foreground focus:opacity-100 max-md:opacity-100 print:hidden">
      <MessageSquarePlus className="size-3" /> Ghi chú
    </button>
  );
}

/** Tình trạng: bấm nhãn → chọn tình trạng (lưu ngay) + hạn giữ chỗ / hạn cọc. Huỷ dòng đã xác nhận / đã trả tiền (`paid`) thì hỏi phí huỷ */
export function StatusCell({ status, tone, text: shown, holdUntil, depositDue, reconfirmed, paid, cancelFee, ...ref }: Ref & { /** Phí huỷ điền sẵn */ cancelFee: CancelFee; status: ServiceStatus; tone: PillTone; text: string; holdUntil?: string; depositDue?: string; paid: number; /** Đã gọi lại NCC chốt lịch; undefined = dòng chưa xác nhận */ reconfirmed?: boolean }) {
  const [cancelling, setCancelling] = useState(false);
  const { pending, save } = useSave(ref);
  const [open, setOpen] = useState(false);
  const [hold, setHold] = useState("");
  const [dep, setDep] = useState("");
  const id = `st-${ref.serviceId}`;
  const dirty = hold !== (holdUntil ?? "") || dep !== (depositDue ?? "");
  return (
    <>
      {cancelling && <CancelServiceDialog description={ref.label} paid={paid} suggest={cancelFee} onClose={() => setCancelling(false)} run={(fee) => patchServices(ref.bookingId, [ref.serviceId], { status: "CANCELLED", cancelFee: fee })} />}
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setHold(holdUntil ?? ""); setDep(depositDue ?? ""); } }}>
      <PopoverTrigger asChild>
        <button type="button" disabled={pending} aria-label={`Tình trạng ${shown} · ${ref.label}`} className={cn(pillCls(tone), "cursor-pointer hover:brightness-95 disabled:opacity-50")}>
          {shown}<ChevronDown className="size-3 opacity-60 print:hidden" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60">
        <div role="group" aria-label="Tình trạng" className="flex flex-col">
          {SERVICE_STATUSES.map((x) => (
            <button
              key={x} type="button" aria-pressed={x === status} disabled={pending}
              className={cn("rounded px-2 py-1 text-left hover:bg-accent", x === status && "bg-accent font-medium")}
              // Giữ chỗ: để mở để nhập luôn hạn
              onClick={() => { if (x === status) return; if (x === "CANCELLED" && (paid > 0 || status === "BOOKED")) return void (setOpen(false), setCancelling(true)); save({ status: x, statusWas: status }); if (x !== "ON_HOLD") setOpen(false); }}
            >
              {SERVICE_STATUS_LABEL[x]}
            </button>
          ))}
        </div>
        {reconfirmed !== undefined && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => save({ reconfirmed: !reconfirmed }, undefined, () => setOpen(false))}>{reconfirmed ? "Bỏ đánh dấu chốt lại" : "Đã chốt lại với NCC"}</Button>
        )}
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5 border-t pt-2 text-xs">
          <label htmlFor={`${id}-h`}>Giữ chỗ tới</label><Input id={`${id}-h`} type="date" className="h-7 text-xs" value={hold} onChange={(e) => setHold(e.target.value)} />
          <label htmlFor={`${id}-d`}>Hạn cọc</label><Input id={`${id}-d`} type="date" className="h-7 text-xs" value={dep} onChange={(e) => setDep(e.target.value)} />
        </div>
        <Button size="sm" disabled={!dirty || pending} onClick={() => save({ holdUntil: hold, depositDue: dep }, undefined, () => setOpen(false))}>Lưu hạn</Button>
      </PopoverContent>
    </Popover>
    </>
  );
}

const editCls = "-mx-1 block rounded px-1 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40 outline-none disabled:opacity-50";

/** Ngày (khách sạn: check-in / check-out): bấm để sửa; khách sạn đổi ngày thì số đêm và thành tiền tính lại, giữ số phòng */
export function DateCell({ date, checkOut, startTime, hotel, children, ...ref }: Ref & { date?: string; checkOut?: string; startTime?: string; hotel: boolean; children: React.ReactNode }) {
  const { pending, save } = useSave(ref);
  const [open, setOpen] = useState(false);
  const [d, setD] = useState("");
  const [o, setO] = useState("");
  const [t, setT] = useState("");
  const id = `dt-${ref.serviceId}`;
  const dirty = d !== (date ?? "") || o !== (checkOut ?? "") || t !== (startTime ?? "");
  const submit = () => save({ date: d, ...(hotel || checkOut ? { checkOut: o } : {}), ...(hotel ? {} : { startTime: t }) }, undefined, () => setOpen(false));
  return (
    <Popover open={open} onOpenChange={(x) => { setOpen(x); if (x) { setD(date ?? ""); setO(checkOut ?? ""); setT(startTime ?? ""); } }}>
      <PopoverTrigger asChild><button type="button" disabled={pending} aria-label={`Sửa ngày · ${ref.label}`} className={editCls}>{children}</button></PopoverTrigger>
      <PopoverContent align="start" className="w-56">
        <form className="grid gap-2 text-xs" onSubmit={(e) => { e.preventDefault(); if (dirty) submit(); }}>
          <label htmlFor={`${id}-d`}>{hotel ? "Check-in" : "Ngày"}</label><Input id={`${id}-d`} type="date" className="h-8 text-xs" value={d} onChange={(e) => setD(e.target.value)} />
          {(hotel || checkOut) && <><label htmlFor={`${id}-o`}>Check-out</label><Input id={`${id}-o`} type="date" className="h-8 text-xs" value={o} onChange={(e) => setO(e.target.value)} /></>}
          {!hotel && <><label htmlFor={`${id}-t`}>Giờ</label><Input id={`${id}-t`} inputMode="numeric" autoComplete="off" placeholder="08:30" className="h-8 text-xs" value={t} onChange={(e) => setT(e.target.value)} /></>}
          <Button size="sm" type="submit" disabled={!dirty || pending}>Lưu ngày</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** NCC / guide: bấm để tìm và đổi (lưu ngay khi chọn) */
export function PayeeCell({ category, payee, name, canCreate, children, ...ref }: Ref & { category: ServiceCategory; payee?: string; name?: string; canCreate?: boolean; children: React.ReactNode }) {
  const { pending, save } = useSave(ref);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><button type="button" disabled={pending} aria-label={`Đổi NCC · ${ref.label}`} className={editCls}>{children}</button></PopoverTrigger>
      <PopoverContent align="start" className="w-80 overflow-visible"><PayeePick {...ref} category={category} payee={payee} name={name} canCreate={canCreate} autoFocus onPick={(id) => save({ payee: id }, undefined, () => setOpen(false))} /></PopoverContent>
    </Popover>
  );
}
export function PayeePick({ bookingId, serviceId, category, payee, name, canCreate, autoFocus, onPick }: Ref & { autoFocus?: boolean; category: ServiceCategory; payee?: string; name?: string; canCreate?: boolean; onPick: (id: string) => void }) {
  const data = useOpsCatalog(bookingId, category);
  if (!data) return <p className="text-sm text-muted-foreground">{data === undefined ? "Đang tải danh sách NCC…" : "Không tải được danh sách NCC"}</p>;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={`sup-${serviceId}`} className="text-xs">Nhà cung cấp</label>
      <SupplierPicker autoFocus={autoFocus} id={`sup-${serviceId}`} options={data.suppliers} types={SERVICE_SUPPLIER_TYPES[category] ?? []} defaultId={payee} defaultName={name} canCreate={canCreate} onPick={onPick} />
    </div>
  );
}

const SMALL: Record<"bookingRef" | "driverInfo", { label: string; placeholder: string }> = {
  bookingRef: { label: "Code booking", placeholder: "+ code booking" },
  driverInfo: { label: "Lái xe", placeholder: "+ lái xe, SĐT, biển số" },
};
/** Code booking NCC / lái xe: ô chữ nhỏ dưới tên NCC, tự lưu khi rời ô */
export function RefCell({ value, field = "bookingRef", ...ref }: Ref & { value?: string; field?: keyof typeof SMALL }) {
  const { pending, save } = useSave(ref);
  const skip = useRef(false);
  return (
    <>
    {/* textarea: tên lái xe + SĐT + biển số dài hơn ô thì xuống dòng, không bị cắt */}
    <textarea
      rows={1}
      key={value ?? ""}
      aria-label={`${SMALL[field].label} · ${ref.label}`}
      defaultValue={value}
      placeholder={SMALL[field].placeholder}
      maxLength={200}
      disabled={pending}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
        if (e.key === "Escape") { skip.current = true; e.currentTarget.value = value ?? ""; e.currentTarget.blur(); }
      }}
      onBlur={(e) => {
        const el = e.currentTarget;
        if (skip.current) { skip.current = false; return; }
        if (el.value.trim() !== (value ?? "")) save({ [field]: el.value.replace(/\s+/g, " ") }, () => { el.value = value ?? ""; });
      }}
      className={cn("-mx-1 block min-h-6 field-sizing-content w-full max-w-44 resize-none rounded border border-transparent bg-transparent px-1 py-0.5 text-xs leading-4 outline-none placeholder:text-muted-foreground/70 hover:border-input focus:border-ring focus:bg-card focus:ring-2 focus:ring-ring/30 print:hidden")}
    />
    {value && <span className="hidden print:block">{value}</span>}
    </>
  );
}

/** Việc còn lại của tour — tự lưu khi rời ô */
export function OpsTodo({ bookingId, value, editable }: { bookingId: string; value?: string; editable: boolean }) {
  const [pending, start] = useRun();
  // Có thể hiện 2 nơi (trang ở màn nhỏ + panel)
  const id = useId();
  if (!editable && !value) return null;
  return (
    <div data-slot="card" className={cn("rounded-xl border bg-card px-4 py-3", !value && "print:hidden")}>
      <label htmlFor={id} className="text-sm font-semibold">Việc còn lại</label>
      {editable && value && <p className="mt-1 hidden text-sm whitespace-pre-line print:block">{value}</p>}
      {editable ? (
        <textarea
          id={id} key={value ?? ""} rows={Math.min(6, Math.max(1, (value ?? "").split("\n").length))} defaultValue={value} maxLength={2000} disabled={pending} placeholder="Chờ KS Sapa gửi code, xin số hộ chiếu…"
          className="mt-1 block w-full resize-y rounded-md border border-input bg-transparent px-2 py-1.5 text-sm outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 disabled:opacity-60 print:hidden"
          onBlur={(e) => {
            const v = e.target.value;
            if (v.trim() === (value ?? "").trim()) return;
            start(async () => { const r = await saveOpsTodo(bookingId, v); if (r.error) toast.error(r.error); else toast.success("Đã lưu việc còn lại"); });
          }}
        />
      ) : <p className="mt-1 text-sm whitespace-pre-line">{value}</p>}
    </div>
  );
}
