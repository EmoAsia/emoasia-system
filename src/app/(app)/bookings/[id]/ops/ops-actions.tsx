"use client";

import { RegionSelect } from "@/components/region-select";
import { MethodSelect } from "@/components/method-select";
import { MoneyInput } from "@/components/money-input";
import {
  PRODUCT_TO_SERVICE, SEASON_LABEL, UNIT_LABEL, defaultSupplierFor, priceFor, priceVnd, supplierPriceFor, type Product, type ProductPrice, type SupplierProduct,
} from "@/lib/domain/catalog";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CheckCircle2, Pencil, Plus, Printer, RotateCcw, Trash2, Wallet } from "lucide-react";
import {
  addOpsLog, changeBookingCode, completeOps, deleteService, paySupplier, reopenOps, saveService, setOpsDone, updateOpsInfo,
} from "@/app/actions/bookings";
import { saveGuideTxn } from "@/app/actions/finance";
import { ActionDialog, InlineActionForm } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SERVICE_CATEGORY_LABEL, SERVICE_STATUS_LABEL, VAT_LABEL } from "@/lib/domain/labels";
import { IMPORT_COST_DESCRIPTION, SERVICE_SUPPLIER_TYPES } from "@/lib/domain/suppliers";
import { SupplierPicker, pickSupplierIn, type SupplierOption } from "@/components/supplier-picker";
import { SERVICE_STATUSES, VAT_OPTIONS, type Booking, type OpsService, type ServiceCategory } from "@/lib/domain/types";

const DATE_LABEL: Partial<Record<ServiceCategory, [string, string]>> = { HOTEL: ["Check-in", "Check-out"] };
const DETAIL_LABEL: Partial<Record<ServiceCategory, string>> = {
  HOTEL: "Hạng phòng / loại giường",
  TRANSPORT: "Loại xe",
  GUIDE: "Số ngày / lưu đêm",
  FLIGHT: "Chặng / giờ bay",
};

export function ServiceDialog({
  bookingId, category, s, regions, catalog, importCost,
}: {
  bookingId: string;
  category: ServiceCategory;
  s?: OpsService;
  regions: string[];
  /** Danh mục để chọn nhanh (lọc theo nhóm dịch vụ) */
  catalog?: CatalogOptions;
  /** Booking còn dòng "Chi phí chuẩn (import)" → khi thêm dịch vụ chi tiết, đề nghị thay thế để không tính chi phí 2 lần */
  importCost?: number;
}) {
  const [d1, d2] = DATE_LABEL[category] ?? ["Ngày", ""];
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
          {catalog && <CatalogPicker category={category} catalog={catalog} />}
          <Field label="Nội dung *" htmlFor="description" error={e.description} className="sm:col-span-2">
            <Input id="description" name="description" defaultValue={s?.description} placeholder={category === "HOTEL" ? "Babylon Grand" : "Đón bay + city tour 1/2 ngày"} />
          </Field>
          <Field label="Nhà cung cấp" htmlFor="supplierName" error={e.supplierName}>
            <SupplierPicker options={catalog?.suppliers ?? []} types={SERVICE_SUPPLIER_TYPES[category] ?? []} defaultId={s?.supplierId} defaultName={s?.supplierName} canCreate={catalog?.canCreateSupplier} error={e.supplierName} onPick={catalog ? (sid, f) => { fillContact(catalog, sid, f); applySupplierPrice(catalog, sid, f); } : undefined} />
          </Field>
          <Field label="Vùng" htmlFor="region">
            <RegionSelect regions={regions} defaultValue={s?.region} />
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
            <Field label={category === "FLIGHT" ? "Giá vốn / khách" : "Đơn giá"} htmlFor="unitPrice" error={e.unitPrice}><MoneyInput id="unitPrice" name="unitPrice" defaultValue={s?.unitPrice ?? 0} /></Field>
            <Field label={category === "HOTEL" ? "Phòng × đêm" : "Số lượng"} htmlFor="quantity" error={e.quantity} info={category === "HOTEL" ? "Số phòng nhân số đêm — vd 2 phòng × 4 đêm = 8" : undefined}><Input id="quantity" name="quantity" inputMode="decimal" defaultValue={s?.quantity ?? 1} /></Field>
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

export function PaySupplierDialog({ bookingId, serviceId, due, today, bankUnverified, funds, methods, needsApproval }: { bookingId: string; serviceId: string; due: number; today: string; bankUnverified?: boolean; funds?: FundOption[]; methods: string[]; needsApproval?: boolean }) {
  return (
    <ActionDialog
      trigger={<Button variant="ghost" size="icon" className="size-7" aria-label={needsApproval ? "Đề nghị trả NCC" : "Thanh toán NCC"}><Wallet className="size-3.5" /></Button>}
      title={needsApproval ? "Đề nghị trả nhà cung cấp" : "Thanh toán nhà cung cấp"}
      info={needsApproval ? "Kế toán duyệt xong mới tính vào Đã trả và trừ quỹ. Kế toán có thể sửa ngày, quỹ, số tiền khi duyệt." : undefined}
      action={paySupplier.bind(null, bookingId, serviceId)}
      successMessage={needsApproval ? "Đã gửi đề nghị — chờ Kế toán duyệt" : "Đã ghi thanh toán NCC"}
    >
      {(e) => (
        <>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} /></Field>
          <Field label="Số tiền" htmlFor="amount" error={e.amount}><MoneyInput id="amount" name="amount" defaultValue={due > 0 ? due : ""} /></Field>
          <FundSelect funds={funds} label="Trả từ quỹ" />
          <Field label="Phương thức" htmlFor="method"><MethodSelect methods={methods} /></Field>
          <Field label="Thông tin chuyển khoản" htmlFor="note"><Input id="note" name="note" /></Field>
          {bankUnverified && <UnverifiedBankConfirm name="confirmUnverified" />}
        </>
      )}
    </ActionDialog>
  );
}

/** Trạng thái BKK: chọn trong các giá trị đã dùng (từ sheet / booking khác); "Khác…" để gõ giá trị mới */
function BkkStatusField({ value, options }: { value?: string; options: string[] }) {
  const list = [...new Set([...(value ? [value] : []), ...options])];
  const [custom, setCustom] = useState(false);
  return (
    <Field label="Trạng thái BKK" htmlFor="bkkStatus">
      {custom ? (
        <Input id="bkkStatus" name="bkkStatus" autoFocus />
      ) : (
        <NativeSelect id="bkkStatus" name="bkkStatus" defaultValue={value ?? ""} onChange={(e) => e.target.value === "__custom" && setCustom(true)}>
          <option value="">—</option>
          {list.map((o) => <option key={o} value={o}>{o}</option>)}
          <option value="__custom">Khác…</option>
        </NativeSelect>
      )}
    </Field>
  );
}

export function OpsInfoDialog({ b, bkkOptions }: { b: Booking; bkkOptions: string[] }) {
  return (
    <ActionDialog trigger={<Button variant="outline" size="sm"><Pencil /> Sửa</Button>} title="Thông tin điều hành" info="Chuyến bay / visa / ăn uống sửa ở tab Danh sách khách" action={updateOpsInfo.bind(null, b.id)} className="sm:max-w-2xl" formClassName="sm:grid-cols-2">
      {() => (
        <>
          <BkkStatusField value={b.bkkStatus} options={bkkOptions} />
          <Field label="Cut-off date" htmlFor="cutOffDate"><Input id="cutOffDate" name="cutOffDate" type="date" defaultValue={b.cutOffDate} /></Field>
          <Field label="VAT" htmlFor="vatNote"><Textarea id="vatNote" name="vatNote" rows={2} defaultValue={b.vatNote} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

/** Chốt tour (Kế toán / Ops Manager / Quản lý). `warn`: nhãn còn vướng — chỉ nhắc, không chặn */
/** `ended` = tour đã kết thúc → nút chính; chưa kết thúc → nút phụ, hỏi lại trước khi chốt */
export function CompleteOpsButton({ bookingId, blocker, warn, ended = true, size = "sm" }: { bookingId: string; blocker?: string; warn?: string; ended?: boolean; size?: "sm" | "xs" | "default" }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size={size === "xs" ? "sm" : size}
      variant={ended ? "default" : "outline"}
      className={size === "xs" ? "h-7 px-2 text-xs" : undefined}
      disabled={pending}
      title={blocker}
      onClick={() => {
        if (blocker) return toast.error(blocker);
        const head = ended ? "" : "Tour chưa kết thúc. ";
        if (!confirm(`${head}${warn ? `Còn: ${warn}. Vẫn chốt tour?` : "Chốt tour?"} Giá bán + chi phí sẽ khoá, hoa hồng chốt.`)) return;
        start(async () => {
          const r = await completeOps(bookingId);
          if (r.error) toast.error(r.error);
          else toast.success("Đã chốt tour");
        });
      }}
    >
      <CheckCircle2 /> Chốt tour
    </Button>
  );
}

export function ReopenDialog({ bookingId }: { bookingId: string }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><RotateCcw /> Mở lại</Button>}
      title="Mở lại tour đã chốt"
      description="Giá bán / chi phí mở khoá, hoa hồng đã chốt (nếu có) quay về Tạm tính; Quản lý, sales và điều hành được báo."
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

export function OpsLogForm({ bookingId, sales }: { bookingId: string; sales?: boolean }) {
  return (
    <InlineActionForm action={addOpsLog.bind(null, bookingId)} submitLabel="Thêm ghi chú" successMessage="Đã thêm" className="print:hidden">
      {(e) => (
        <Field label="Operation note" htmlFor="content" error={e.content} info={sales ? "Chuyển yêu cầu / thay đổi của khách cho điều hành — người điều hành phụ trách được báo" : undefined}>
          <Textarea id="content" name="content" rows={2} />
        </Field>
      )}
    </InlineActionForm>
  );
}

/** Đổi code sau khi gửi điều hành (Quản lý / điều hành) */
export function ChangeCodeDialog({ bookingId, code }: { bookingId: string; code: string }) {
  return (
    <ActionDialog trigger={<Button variant="outline" size="sm"><Pencil /> Đổi code</Button>} title="Đổi code tour" description="Sales được báo. Nhớ báo lại nhà cung cấp nếu đã gửi code cũ." action={changeBookingCode.bind(null, bookingId)}>
      {(e) => (
        <Field label="Code mới" htmlFor="code" error={e.code}><Input id="code" name="code" className="font-mono" defaultValue={code} /></Field>
      )}
    </ActionDialog>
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
  /** NCC ↔ dịch vụ chung (D22 GĐ2) — chọn sẵn NCC ưu tiên + giá của NCC */
  supplierProducts: SupplierProduct[];
  usdRate: number;
  suppliers: SupplierOption[];
  /** Được Tạo NCC nhanh (nháp) */
  canCreateSupplier?: boolean;
  pax: number;
  defaultDate: string;
}

const priceHint = (price: ProductPrice, supplierName: string | undefined, date: string, p: Product, usdRate: number) =>
  `Giá ${supplierName ? `${supplierName} ` : ""}${SEASON_LABEL[price.season].toLowerCase()} ngày ${date.split("-").reverse().join("/")}: ${
    price.currency === "USD" ? `${price.cost} USD ≈ ${priceVnd(price, usdRate).toLocaleString("vi-VN")}đ` : `${price.cost.toLocaleString("vi-VN")}đ`
  }/${UNIT_LABEL[p.unit]}`;

/** Chọn NCC → ô Liên hệ trống thì điền người liên hệ · SĐT của NCC */
function fillContact(catalog: CatalogOptions, supplierId: string, f: HTMLFormElement | null) {
  const i = f?.elements.namedItem("contactInfo") as HTMLInputElement | null;
  const c = catalog.suppliers.find((x) => x.id === supplierId)?.contact;
  if (i && c && !i.value.trim()) i.value = c;
}

/** Đổi NCC khi đã chọn dịch vụ danh mục → lấy giá của NCC đó (nếu có) */
function applySupplierPrice(catalog: CatalogOptions, supplierId: string, f: HTMLFormElement | null) {
  if (!f) return;
  const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement | null;
  const p = catalog.products.find((x) => x.id === el("productId")?.value);
  if (!p || p.supplierId) return;
  const date = el("date")?.value || catalog.defaultDate;
  const sp = supplierPriceFor(catalog.prices.filter((x) => x.productId === p.id), p, supplierId, date, catalog.pax);
  const i = el("unitPrice");
  if (sp && i) {
    i.value = String(priceVnd(sp, catalog.usdRate));
    toast.info(`Đã lấy giá NCC: ${priceHint(sp, catalog.suppliers.find((x) => x.id === supplierId)?.name, date, p, catalog.usdRate)}`);
  }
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
          const ps = catalog.prices.filter((x) => x.productId === p.id);
          const sid = defaultSupplierFor(p, catalog.supplierProducts);
          const sup = catalog.suppliers.find((x) => x.id === sid);
          // Giá NCC (dịch vụ chung có giá riêng của NCC) → ưu tiên; không có → giá chuẩn
          const sp = sup && !p.supplierId ? supplierPriceFor(ps, p, sup.id, date, catalog.pax) : undefined;
          const price = sp ?? priceFor(ps, p.unit, date, catalog.pax);
          const set = (n: string, v: string) => {
            const i = el(n);
            if (i) i.value = v;
          };
          set("productId", p.id);
          // Không xoá chữ sales đã ghi: nội dung cũ chuyển vào ghi chú, chi tiết cũ giữ nguyên
          const oldDesc = el("description")?.value.trim() ?? "";
          if (oldDesc && oldDesc !== p.name) {
            const note = el("note")?.value.trim() ?? "";
            const line = `Yêu cầu: ${oldDesc}`;
            if (!note.includes(line)) set("note", note ? `${line} · ${note}` : line);
          }
          set("description", p.name);
          if (p.vehicle && !el("detail")?.value.trim()) set("detail", p.vehicle);
          if (sup) {
            pickSupplierIn(f, sup);
            fillContact(catalog, sup.id, f);
          }
          if (price) set("unitPrice", String(priceVnd(price, catalog.usdRate)));
          // Số lượng: chỉ điền khi đang trống / 1 (giữ số đã tính từ yêu cầu của sales)
          if ((p.unit === "PAX" || p.unit === "TICKET") && Number(el("quantity")?.value || 0) <= 1) set("quantity", String(catalog.pax));
          setHint(price ? priceHint(price, sp ? sup?.name : undefined, date, p, catalog.usdRate) : `Không có giá cho ngày ${date.split("-").reverse().join("/")} — nhập tay`);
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

/** Chặn mềm (D22 GĐ4): TK ngân hàng NCC chưa xác minh → phải tick xác nhận, kế toán được báo */
export function UnverifiedBankConfirm({ name, checked, onChange }: { name?: string; checked?: boolean; onChange?: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <input type="checkbox" name={name} required={!!name} checked={checked} onChange={onChange && ((e) => onChange(e.target.checked))} className="mt-0.5" />
      <span>TK ngân hàng của NCC chưa được xác minh. Tôi đã kiểm tra số tài khoản với NCC — vẫn ghi (kế toán sẽ được báo).</span>
    </label>
  );
}

/** Điều hành báo "Điều xong" (chỉ là trạng thái, Kế toán chốt sau) / bỏ đánh dấu */
export function OpsDoneButton({ bookingId, done }: { bookingId: string; done: boolean }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant={done ? "outline" : "default"}
      disabled={pending}
      onClick={() => {
        if (!confirm(done ? "Bỏ đánh dấu Điều xong?" : "Báo Điều xong? Kế toán được báo để rà và chốt tour; sửa dịch vụ sau đó vẫn được nhưng sẽ báo Kế toán.")) return;
        start(async () => {
          const r = await setOpsDone(bookingId, !done);
          if (r.error) toast.error(r.error);
          else toast.success(done ? "Đã bỏ đánh dấu" : "Đã báo Điều xong");
        });
      }}
    >
      {done ? <RotateCcw /> : <CheckCircle2 />} {done ? "Bỏ Điều xong" : "Điều xong"}
    </Button>
  );
}

/** Tạm ứng / hoàn ứng / guide chi — ghi từ phiếu điều tour (điều hành phụ trách hoặc Kế toán) */
export function GuideTxnDialog({ bookingId, guides, funds, methods, today, needsConfirm }: { bookingId: string; guides: { id: string; name: string }[]; funds?: FundOption[]; methods: string[]; today: string; needsConfirm: boolean }) {
  const [kind, setKind] = useState<"GUIDE_ADVANCE" | "GUIDE_RETURN" | "GUIDE_SPEND">("GUIDE_ADVANCE");
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline"><Wallet /> Tạm ứng guide</Button>}
      title="Tạm ứng guide"
      info={needsConfirm ? "Tạm ứng: Kế toán duyệt xong mới trừ quỹ và tính guide đang giữ. Hoàn ứng / guide chi: tính ngay, Kế toán xác nhận sau (đối chiếu sao kê / chứng từ)." : undefined}
      action={saveGuideTxn.bind(null, bookingId)}
      successMessage="Đã ghi"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Loại" htmlFor="gkind">
            <NativeSelect id="gkind" name="kind" value={kind} onChange={(ev) => setKind(ev.target.value as typeof kind)}>
              <option value="GUIDE_ADVANCE">Tạm ứng (quỹ → guide)</option>
              <option value="GUIDE_RETURN">Hoàn ứng (guide → quỹ)</option>
              <option value="GUIDE_SPEND">Guide chi từ tạm ứng</option>
            </NativeSelect>
          </Field>
          <Field label="Ngày" htmlFor="gdate" error={e.date}><Input id="gdate" name="date" type="date" defaultValue={today} /></Field>
          <Field label="Guide" htmlFor="resourceId" error={e.resourceId}>
            <NativeSelect id="resourceId" name="resourceId" defaultValue="">
              <option value="" disabled>— Chọn guide —</option>
              {guides.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </NativeSelect>
          </Field>
          {kind !== "GUIDE_SPEND" && <FundSelect funds={funds} label={kind === "GUIDE_RETURN" ? "Vào quỹ" : "Từ quỹ"} required />}
          {e.accountId && <p className="text-sm text-destructive sm:col-span-2">{e.accountId}</p>}
          <Field label="Số tiền (VND)" htmlFor="gamount" error={e.amount}><MoneyInput id="gamount" name="amount" /></Field>
          <Field label="Phương thức" htmlFor="method"><MethodSelect methods={methods} /></Field>
          <Field label="Nội dung" htmlFor="gnote" className="sm:col-span-2"><Input id="gnote" name="note" /></Field>
        </>
      )}
    </ActionDialog>
  );
}
