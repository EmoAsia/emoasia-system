"use client";

import { PRODUCT_TO_SERVICE, SEASON_LABEL, UNIT_LABEL, priceFor, type Product, type ProductPrice } from "@/lib/domain/catalog";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CheckCircle2, Pencil, Plus, Printer, RotateCcw, Trash2, Wallet } from "lucide-react";
import {
  addOpsLog, addTraveller, completeOps, deleteService, deleteTraveller, paySupplier, reopenOps, saveService, updateOpsInfo,
} from "@/app/actions/bookings";
import { ActionDialog, InlineActionForm } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SERVICE_CATEGORY_LABEL, SERVICE_STATUS_LABEL, VAT_LABEL } from "@/lib/domain/labels";
import { IMPORT_COST_DESCRIPTION, similarSupplier } from "@/lib/domain/suppliers";
import { SERVICE_STATUSES, VAT_OPTIONS, type Booking, type OpsService, type ServiceCategory } from "@/lib/domain/types";

const DATE_LABEL: Partial<Record<ServiceCategory, [string, string]>> = { HOTEL: ["Check-in", "Check-out"] };
const DETAIL_LABEL: Partial<Record<ServiceCategory, string>> = {
  HOTEL: "SL + hạng phòng",
  TRANSPORT: "Loại xe",
  GUIDE: "Số ngày / lưu đêm",
  FLIGHT: "Chặng / giờ bay",
};

export function ServiceDialog({
  bookingId, category, s, regions, catalog, knownSuppliers = [], importCost,
}: {
  bookingId: string;
  category: ServiceCategory;
  s?: OpsService;
  regions: string[];
  /** Danh mục để chọn nhanh (lọc theo nhóm dịch vụ) */
  catalog?: CatalogOptions;
  /** Tên NCC đã dùng (gợi ý + cảnh báo gần trùng khi nhập tự do) */
  knownSuppliers?: string[];
  /** Booking còn dòng "Chi phí chuẩn (import)" → khi thêm dịch vụ chi tiết, đề nghị thay thế để không tính chi phí 2 lần */
  importCost?: number;
}) {
  const [d1, d2] = DATE_LABEL[category] ?? ["Ngày", ""];
  const [similar, setSimilar] = useState<string>();
  return (
    <ActionDialog
      trigger={
        s ? (
          <Button variant="ghost" size="icon" className="size-7" aria-label="Sửa"><Pencil className="size-3.5" /></Button>
        ) : (
          <Button variant="outline" size="sm"><Plus /> Thêm</Button>
        )
      }
      title={`${s ? "Sửa" : "Thêm"} — ${SERVICE_CATEGORY_LABEL[category]}`}
      action={saveService.bind(null, bookingId, s?.id ?? null)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <input type="hidden" name="category" value={category} />
          <input type="hidden" name="productId" defaultValue={s?.productId ?? ""} />
          <input type="hidden" name="supplierId" defaultValue={s?.supplierId ?? ""} />
          {catalog && <CatalogPicker category={category} catalog={catalog} />}
          <Field label="Nội dung *" htmlFor="description" error={e.description} className="sm:col-span-2">
            <Input id="description" name="description" defaultValue={s?.description} placeholder={category === "HOTEL" ? "Babylon Grand" : "Đón bay + city tour 1/2 ngày"} />
          </Field>
          <Field label="Nhà cung cấp" htmlFor="supplierName">
            <Input
              id="supplierName"
              name="supplierName"
              defaultValue={s?.supplierName}
              list="supplier-names"
              autoComplete="off"
              onChange={(ev) => {
                const f = ev.currentTarget.form;
                const match = catalog?.suppliers.find((x) => x.name.toLowerCase() === ev.currentTarget.value.trim().toLowerCase());
                if (f) (f.elements.namedItem("supplierId") as HTMLInputElement).value = match?.id ?? "";
                setSimilar(similarSupplier(ev.currentTarget.value, knownSuppliers));
              }}
            />
            <datalist id="supplier-names">{knownSuppliers.map((n) => <option key={n} value={n} />)}</datalist>
            {similar && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Gần trùng NCC đã có —{" "}
                <button
                  type="button"
                  className="font-medium underline"
                  onClick={(ev) => {
                    const input = ev.currentTarget.form?.elements.namedItem("supplierName") as HTMLInputElement | null;
                    if (input) input.value = similar;
                    const match = catalog?.suppliers.find((x) => x.name === similar);
                    const sid = ev.currentTarget.form?.elements.namedItem("supplierId") as HTMLInputElement | null;
                    if (sid) sid.value = match?.id ?? "";
                    setSimilar(undefined);
                  }}
                >
                  dùng “{similar}”
                </button>{" "}
                để không bị tách thành 2 NCC.
              </p>
            )}
          </Field>
          <Field label="Vùng" htmlFor="region">
            <Input id="region" name="region" list="regions" defaultValue={s?.region} />
            <datalist id="regions">{regions.map((r) => <option key={r} value={r} />)}</datalist>
          </Field>
          <Field label={d1} htmlFor="date"><Input id="date" name="date" type="date" defaultValue={s?.date} /></Field>
          {d2 ? (
            <Field label={d2} htmlFor="checkOut"><Input id="checkOut" name="checkOut" type="date" defaultValue={s?.checkOut} /></Field>
          ) : (
            <Field label="Tình trạng" htmlFor="status">
              <NativeSelect id="status" name="status" defaultValue={s?.status ?? "PENDING"}>
                {SERVICE_STATUSES.map((x) => <option key={x} value={x}>{SERVICE_STATUS_LABEL[x]}</option>)}
              </NativeSelect>
            </Field>
          )}
          {d2 && (
            <Field label="Tình trạng" htmlFor="status">
              <NativeSelect id="status" name="status" defaultValue={s?.status ?? "PENDING"}>
                {SERVICE_STATUSES.map((x) => <option key={x} value={x}>{SERVICE_STATUS_LABEL[x]}</option>)}
              </NativeSelect>
            </Field>
          )}
          <Field label={DETAIL_LABEL[category] ?? "Chi tiết"} htmlFor="detail"><Input id="detail" name="detail" defaultValue={s?.detail} /></Field>
          <Field label="Code booking NCC" htmlFor="bookingRef"><Input id="bookingRef" name="bookingRef" defaultValue={s?.bookingRef} /></Field>
          <Field label={category === "GUIDE" ? "Thông tin guide" : category === "TRANSPORT" ? "Thông tin lái xe" : "Liên hệ"} htmlFor="contactInfo">
            <Input id="contactInfo" name="contactInfo" defaultValue={s?.contactInfo} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label={category === "FLIGHT" ? "Giá vốn / khách" : "Đơn giá"} htmlFor="unitPrice" error={e.unitPrice}><Input id="unitPrice" name="unitPrice" inputMode="numeric" defaultValue={s?.unitPrice ?? 0} /></Field>
            <Field label={category === "HOTEL" ? "Số phòng × đêm" : "Số lượng"} htmlFor="quantity" error={e.quantity}><Input id="quantity" name="quantity" inputMode="decimal" defaultValue={s?.quantity ?? 1} /></Field>
          </div>
          <Field label="NCC giữ chỗ đến" htmlFor="holdUntil" hint="Khi tình trạng là “NCC giữ chỗ”"><Input id="holdUntil" name="holdUntil" type="date" defaultValue={s?.holdUntil} /></Field>
          <Field label="Hạn cọc / thanh toán NCC" htmlFor="depositDue"><Input id="depositDue" name="depositDue" type="date" defaultValue={s?.depositDue} /></Field>
          <Field label="VAT" htmlFor="vat">
            <NativeSelect id="vat" name="vat" defaultValue={s?.vat ?? ""}>
              <option value="">— Chưa rõ —</option>
              {VAT_OPTIONS.map((v) => <option key={v} value={v}>{VAT_LABEL[v]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Ghi chú" htmlFor="note" className="sm:col-span-2"><Input id="note" name="note" defaultValue={s?.note} /></Field>
          {!s && importCost !== undefined && (
            <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm sm:col-span-2 dark:border-amber-800 dark:bg-amber-950/40">
              <input type="checkbox" name="replaceImportCost" defaultChecked className="mt-1" />
              <span>
                Xoá dòng <b>{IMPORT_COST_DESCRIPTION}</b> ({importCost.toLocaleString("vi-VN")}đ — tổng chi phí lấy từ sheet) khi thêm dịch vụ chi tiết này
                <span className="block text-xs text-muted-foreground">Giữ cả hai thì chi phí bị tính 2 lần → lợi nhuận và hoa hồng ước tính sai. Nhớ nhập đủ các dịch vụ còn lại.</span>
              </span>
            </label>
          )}
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteServiceButton({ bookingId, serviceId }: { bookingId: string; serviceId: string }) {
  const [pending, start] = useTransition();
  return (
    <Button variant="ghost" size="icon" className="size-7" aria-label="Xoá" disabled={pending} onClick={() => confirm("Xoá dịch vụ này?") && start(() => deleteService(bookingId, serviceId))}>
      <Trash2 className="size-3.5" />
    </Button>
  );
}

export function PaySupplierDialog({ bookingId, serviceId, due, today }: { bookingId: string; serviceId: string; due: number; today: string }) {
  return (
    <ActionDialog
      trigger={<Button variant="ghost" size="icon" className="size-7" aria-label="Thanh toán NCC"><Wallet className="size-3.5" /></Button>}
      title="Thanh toán nhà cung cấp"
      action={paySupplier.bind(null, bookingId, serviceId)}
      successMessage="Đã ghi thanh toán NCC"
    >
      {(e) => (
        <>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} /></Field>
          <Field label="Số tiền" htmlFor="amount" error={e.amount}><Input id="amount" name="amount" inputMode="numeric" defaultValue={due > 0 ? due : ""} /></Field>
          <Field label="Phương thức" htmlFor="method"><Input id="method" name="method" placeholder="Chuyển khoản cty / tiền mặt…" /></Field>
          <Field label="Thông tin chuyển khoản" htmlFor="note"><Input id="note" name="note" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function TravellerDialog({ bookingId }: { bookingId: string }) {
  return (
    <ActionDialog trigger={<Button variant="outline" size="sm"><Plus /> Thêm khách</Button>} title="Thêm khách vào danh sách đoàn" action={addTraveller.bind(null, bookingId)} formClassName="sm:grid-cols-2" className="sm:max-w-xl">
      {(e) => (
        <>
          <Field label="Họ tên (như hộ chiếu) *" htmlFor="name" error={e.name} className="sm:col-span-2"><Input id="name" name="name" /></Field>
          <Field label="Giới tính" htmlFor="sex">
            <NativeSelect id="sex" name="sex" defaultValue=""><option value="">—</option><option value="F">Nữ</option><option value="M">Nam</option></NativeSelect>
          </Field>
          <Field label="Ngày sinh" htmlFor="dob"><Input id="dob" name="dob" type="date" /></Field>
          <Field label="Số hộ chiếu" htmlFor="passportNo"><Input id="passportNo" name="passportNo" /></Field>
          <Field label="Hết hạn hộ chiếu" htmlFor="passportExpiry"><Input id="passportExpiry" name="passportExpiry" type="date" /></Field>
          <Field label="Quốc tịch" htmlFor="nationality"><Input id="nationality" name="nationality" /></Field>
          <Field label="Ghi chú" htmlFor="note"><Input id="note" name="note" placeholder="Tour leader, sinh nhật…" /></Field>
          <Field label="Phòng" htmlFor="room" hint="Khách cùng phòng ghi giống nhau, vd. R1 DBL"><Input id="room" name="room" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteTravellerButton({ bookingId, travellerId }: { bookingId: string; travellerId: string }) {
  const [pending, start] = useTransition();
  return (
    <Button variant="ghost" size="icon" className="size-7 print:hidden" aria-label="Xoá" disabled={pending} onClick={() => confirm("Xoá khách này khỏi danh sách?") && start(() => deleteTraveller(bookingId, travellerId))}>
      <Trash2 className="size-3.5" />
    </Button>
  );
}

export function OpsInfoDialog({ b }: { b: Booking }) {
  return (
    <ActionDialog trigger={<Button variant="outline" size="sm"><Pencil /> Sửa</Button>} title="Thông tin điều hành" action={updateOpsInfo.bind(null, b.id)} className="sm:max-w-2xl" formClassName="sm:grid-cols-2">
      {() => (
        <>
          <Field label="Trạng thái BKK" htmlFor="bkkStatus"><Input id="bkkStatus" name="bkkStatus" defaultValue={b.bkkStatus} placeholder="Booked" /></Field>
          <Field label="Cut-off date" htmlFor="cutOffDate"><Input id="cutOffDate" name="cutOffDate" type="date" defaultValue={b.cutOffDate} /></Field>
          <Field label="Thông tin chuyến bay (QT + nội địa)" htmlFor="flightsInfo" className="sm:col-span-2"><Textarea id="flightsInfo" name="flightsInfo" rows={3} defaultValue={b.flightsInfo} placeholder="PR593 MNL 10:50 → HAN 13:15 08/12" /></Field>
          <Field label="Visa" htmlFor="visaInfo"><Textarea id="visaInfo" name="visaInfo" rows={2} defaultValue={b.visaInfo} /></Field>
          <Field label="Chế độ ăn uống" htmlFor="dietary"><Textarea id="dietary" name="dietary" rows={2} defaultValue={b.dietary} /></Field>
          <Field label="Lưu ý khác" htmlFor="otherNotes"><Textarea id="otherNotes" name="otherNotes" rows={2} defaultValue={b.otherNotes} /></Field>
          <Field label="VAT" htmlFor="vatNote"><Textarea id="vatNote" name="vatNote" rows={2} defaultValue={b.vatNote} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function CompleteOpsButton({ bookingId, blocker }: { bookingId: string; blocker?: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      disabled={pending}
      title={blocker}
      onClick={() => {
        if (blocker) return toast.error(blocker);
        if (!confirm("Xác nhận đã đặt & nhập ĐỦ chi phí cho booking này?")) return;
        start(async () => {
          const r = await completeOps(bookingId);
          if (r.error) toast.error(r.error);
          else toast.success("Đã xác nhận Điều xong");
        });
      }}
    >
      <CheckCircle2 /> Điều xong
    </Button>
  );
}

export function ReopenDialog({ bookingId }: { bookingId: string }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><RotateCcw /> Mở lại</Button>}
      title="Mở lại phiếu điều tour"
      description="Hoa hồng đã chốt (nếu có) sẽ quay về Tạm tính và Quản lý được báo."
      action={reopenOps.bind(null, bookingId)}
      submitLabel="Mở lại"
      successMessage="Đã mở lại"
    >
      {(e) => (
        <Field label="Lý do *" htmlFor="reason" error={e.reason}>
          <Textarea id="reason" name="reason" rows={2} placeholder="Khách đổi khách sạn Sapa, phát sinh phụ thu…" />
        </Field>
      )}
    </ActionDialog>
  );
}

export function OpsLogForm({ bookingId }: { bookingId: string }) {
  return (
    <InlineActionForm action={addOpsLog.bind(null, bookingId)} submitLabel="Thêm ghi chú" successMessage="Đã thêm" className="print:hidden">
      {(e) => (
        <Field label="Operation note" htmlFor="content" error={e.content}>
          <Textarea id="content" name="content" rows={2} />
        </Field>
      )}
    </InlineActionForm>
  );
}

export function PrintButton() {
  return (
    <Button variant="outline" size="sm" onClick={() => window.print()} className="print:hidden">
      <Printer /> In
    </Button>
  );
}


export interface CatalogOptions {
  products: Product[];
  prices: ProductPrice[];
  suppliers: { id: string; name: string }[];
  pax: number;
  defaultDate: string;
}

/** Chọn dịch vụ từ danh mục → điền sẵn nội dung, NCC và giá vốn theo ngày + số khách */
function CatalogPicker({ category, catalog }: { category: ServiceCategory; catalog: CatalogOptions }) {
  const options = catalog.products.filter((p) => p.active && PRODUCT_TO_SERVICE[p.category] === category);
  const [hint, setHint] = useState("");
  if (options.length === 0) return null;
  return (
    <Field label="Chọn từ danh mục" htmlFor="catalog-pick" className="sm:col-span-2" hint={hint || "Tự điền nội dung, nhà cung cấp và giá vốn theo ngày dịch vụ"}>
      <NativeSelect
        id="catalog-pick"
        defaultValue=""
        onChange={(ev) => {
          const f = ev.currentTarget.form;
          const p = options.find((x) => x.id === ev.currentTarget.value);
          if (!f || !p) return;
          const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement | null;
          const date = el("date")?.value || catalog.defaultDate;
          const price = priceFor(catalog.prices.filter((x) => x.productId === p.id), p.unit, date, catalog.pax);
          const sup = catalog.suppliers.find((x) => x.id === p.supplierId);
          const set = (n: string, v: string) => {
            const i = el(n);
            if (i) i.value = v;
          };
          set("productId", p.id);
          set("description", p.name);
          if (p.vehicle) set("detail", p.vehicle);
          if (sup) {
            set("supplierName", sup.name);
            set("supplierId", sup.id);
          }
          if (price) set("unitPrice", String(price.cost));
          if (p.unit === "PAX" || p.unit === "TICKET") set("quantity", String(catalog.pax));
          setHint(price ? `Giá ${SEASON_LABEL[price.season].toLowerCase()} ngày ${date.split("-").reverse().join("/")}: ${price.cost.toLocaleString("vi-VN")}đ/${UNIT_LABEL[p.unit]}` : `Không có giá cho ngày ${date.split("-").reverse().join("/")} — nhập tay`);
        }}
      >
        <option value="">— Không dùng danh mục —</option>
        {options.map((p) => (
          <option key={p.id} value={p.id}>{p.name}{p.vehicle ? ` · ${p.vehicle}` : ""}</option>
        ))}
      </NativeSelect>
    </Field>
  );
}
