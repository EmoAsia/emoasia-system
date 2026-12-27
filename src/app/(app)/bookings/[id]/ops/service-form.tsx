"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { saveService } from "@/app/actions/bookings";
import { loadOpsCatalog } from "@/app/actions/ops-catalog";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { SupplierPicker, pickSupplierIn, type SupplierOption } from "@/components/supplier-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  PRODUCT_TO_SERVICE, SEASON_LABEL, UNIT_LABEL, defaultSupplierFor, effectivePrice, priceVnd, supplierPriceFor, type Product, type ProductPrice, type SupplierProduct,
} from "@/lib/domain/catalog";
import { cityNorm } from "@/lib/domain/city";
import { addDays, fmtDate } from "@/lib/domain/dates";
import { SERVICE_CATEGORY_LABEL, SERVICE_STATUS_LABEL, VAT_LABEL } from "@/lib/domain/labels";
import { REQUEST_UNIT, hotelNights, hotelRooms } from "@/lib/domain/ops";
import { GUIDE_PAYEE_CATEGORIES, IMPORT_COST_DESCRIPTION, SERVICE_SUPPLIER_TYPES, guideIdOf, payeeKey } from "@/lib/domain/suppliers";
import { SERVICE_STATUSES, VAT_OPTIONS, type OpsService, type ServiceCategory, type ServiceStatus } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import { cn } from "@/lib/utils";

/** Phần nhẹ gửi kèm trang; danh mục (dịch vụ, giá, NCC) tải khi mở hộp thoại — `loadOpsCatalog` */
export interface CatalogOptions {
  usdRate: number;
  oldPct?: number;
  /** Được Tạo NCC nhanh (nháp) */
  canCreateSupplier?: boolean;
  pax: number;
  defaultDate: string;
  /** Ngày → thành phố của chương trình đã chốt: dịch vụ đúng thành phố xếp lên đầu */
  cityOfDate?: Record<string, string>;
  /** Ngày → chuyến bay trong ngày (gợi ý giờ đón / tiễn) */
  flightOfDate?: Record<string, string>;
}

export interface OpsCatalogData {
  /** Gửi dạng cột (`packRows`) */
  products: PackedRows<Product>;
  prices: PackedRows<ProductPrice>;
  /** NCC ↔ dịch vụ chung (D22 GĐ2) — chọn sẵn NCC ưu tiên + giá của NCC */
  supplierProducts: Pick<SupplierProduct, "productId" | "supplierId" | "preferred" | "active">[];
  suppliers: SupplierOption[];
  /** id thành phố → tên hiện + các cách viết để tìm */
  cities: { id: string; name: string; terms: string }[];
  /** Guide (id danh bạ) → công / ngày */
  guideRates: Record<string, number>;
}

/** Danh mục đã tải (theo booking + loại dịch vụ) — mở lại hộp thoại không tải lại */
const cache = new Map<string, Promise<OpsCatalogData | null>>();
export function useOpsCatalog(bookingId: string, category: ServiceCategory, enabled = true): OpsCatalogData | null | undefined {
  const key = `${bookingId}|${category}`;
  const [data, setData] = useState<OpsCatalogData | null | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let p = cache.get(key);
    if (!p) {
      p = loadOpsCatalog(bookingId, category).then((r) => ("error" in r ? (toast.error(r.error), null) : r), () => null);
      cache.set(key, p);
      p.then((r) => { if (!r) cache.delete(key); });
    }
    let stale = false;
    p.then((r) => { if (!stale) setData(r); });
    return () => { stale = true; };
  }, [key, bookingId, category, enabled]);
  return data;
}

type Spec = {
  name: string;
  placeholder: string;
  detail?: string;
  detailHint?: string;
  date: string;
  qty: string;
  /** Hiện sẵn (không nằm trong Thêm chi tiết) */
  ref?: string;
  contact?: string;
  payee?: string;
};
/** Ô hiện sẵn theo từng loại dịch vụ; phần còn lại nằm trong "Thêm chi tiết" */
const SPEC: Record<ServiceCategory, Spec> = {
  HOTEL: { name: "Khách sạn / tàu", placeholder: "Tìm trong danh mục hoặc gõ tên", detail: "Hạng phòng / loại giường", detailHint: "Deluxe — 2 DBL", date: "Check-in", qty: "Số phòng", ref: "Code booking" },
  TRANSPORT: { name: "Hành trình", placeholder: "Đón sân bay, Hà Nội – Hạ Long…", detail: "Loại xe", detailHint: "16 chỗ", date: "Ngày", qty: "Số xe" },
  GUIDE: { name: "Nội dung", placeholder: "Guide tiếng Anh Hà Nội", detail: "Ngôn ngữ / lưu đêm", date: "Từ ngày", qty: "Số ngày", contact: "Liên hệ guide", payee: "Guide / nhà cung cấp" },
  JOIN_TOUR: { name: "Tour ghép", placeholder: "Hạ Long 1 ngày", detail: "Điểm đón / trả", date: "Ngày", qty: "Số khách" },
  MEAL: { name: "Bữa ăn", placeholder: "Ăn trưa nhà hàng", detail: "Thực đơn / yêu cầu", detailHint: "Set menu, 1 khách ăn chay", date: "Ngày", qty: "Số suất" },
  TICKET: { name: "Vé", placeholder: "Cáp treo Fansipan", detail: "Loại vé", detailHint: "Người lớn, khứ hồi", date: "Ngày", qty: "Số vé" },
  FLIGHT: { name: "Vé máy bay / tàu", placeholder: "HAN – DAD", detail: "Chặng · giờ", detailHint: "VN123 · 08:00 – 09:20", date: "Ngày", qty: "Số khách", ref: "Code vé" },
  VISA: { name: "Dịch vụ", placeholder: "E-visa, fast track Nội Bài", detail: "Quốc tịch / chi tiết", date: "Ngày", qty: "Số khách" },
  OTHER: { name: "Nội dung", placeholder: "Nước suối, hoa, bánh sinh nhật…", detail: "Chi tiết", date: "Ngày", qty: "Số lượng" },
  CANCELLATION: { name: "Nội dung", placeholder: "Phí huỷ khách sạn", date: "Ngày", qty: "Số lượng" },
};

export interface ServiceDialogProps {
  /** Điều khiển từ ngoài (mở từ menu "Thêm dịch vụ") — khi có thì không hiện nút */
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  bookingId: string;
  category: ServiceCategory;
  s?: OpsService;
  catalog: CatalogOptions;
  /** Ngày điền sẵn khi thêm mới, theo loại (khách sạn nối tiếp ngày trả phòng trước) */
  nextDate?: Partial<Record<ServiceCategory, string>>;
  /** Booking còn dòng "Chi phí chuẩn (import)" → khi thêm dịch vụ chi tiết, đề nghị thay thế để không tính chi phí 2 lần */
  importCost?: number;
}

export function ServiceDialog({ bookingId, category, s, catalog, nextDate, importCost, open, onOpenChange }: ServiceDialogProps) {
  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      trigger={open !== undefined ? undefined : <Button variant="ghost" size="icon" className="size-7" aria-label={`Sửa · ${s?.description ?? ""}`}><Pencil className="size-3.5" /></Button>}
      title={`${s ? "Sửa" : "Thêm"} — ${SERVICE_CATEGORY_LABEL[category]}`}
      action={saveService.bind(null, bookingId, s?.id ?? null)}
      againLabel={s ? undefined : "Lưu & thêm tiếp"}
      successMessage={s ? "Đã lưu" : "Đã thêm dịch vụ"}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => <ServiceFields e={e} bookingId={bookingId} category={category} s={s} base={catalog} date0={nextDate?.[category]} importCost={importCost} />}
    </ActionDialog>
  );
}

const numText = (n: number) => String(n).replace(".", ",");
const num = (v: string) => Number(v.trim().replace(",", ".")) || 0;

function ServiceFields({ e, bookingId, category, s, base, date0, importCost }: { e: Record<string, string | undefined>; bookingId: string; category: ServiceCategory; s?: OpsService; base: CatalogOptions; date0?: string; importCost?: number }) {
  const spec = SPEC[category];
  const hotel = category === "HOTEL";
  const loaded = useOpsCatalog(bookingId, category);
  const products = useMemo(() => (loaded ? unpackRows(loaded.products).filter((p) => PRODUCT_TO_SERVICE[p.category] === category) : []), [loaded, category]);
  const prices = useMemo(() => {
    const m = new Map<string, ProductPrice[]>();
    if (loaded) for (const x of unpackRows(loaded.prices)) { const l = m.get(x.productId); if (l) l.push(x); else m.set(x.productId, [x]); }
    return m;
  }, [loaded]);
  const suppliers = useMemo<SupplierOption[]>(() => loaded?.suppliers ?? [], [loaded]);

  const root = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(s?.description ?? "");
  const [productId, setProductId] = useState(s?.productId ?? "");
  const [payee, setPayee] = useState(s ? payeeKey(s) : undefined);
  const [date, setDate] = useState(s ? s.date ?? "" : date0 ?? "");
  const [checkOut, setCheckOut] = useState(s?.checkOut ?? "");
  // Khách sạn cũ có số lượng không chia hết cho số đêm (import, sửa tay) → giữ ô phòng × đêm để không làm đổi tiền
  const split = !hotel || !s || !!hotelRooms(s);
  const byRoom = hotel && split;
  const perPax = category !== "CANCELLATION" && REQUEST_UNIT[category]?.perPax;
  const [qty, setQty] = useState(() => numText(s ? hotelRooms(s)?.rooms ?? s.quantity : perPax ? base.pax : 1));
  const [price, setPrice] = useState(String(Math.round(s?.unitPrice ?? 0) || ""));
  const [auto, setAuto] = useState<string>(); // giá vừa tự điền — sửa tay thì thôi tự đổi theo ngày
  const [detail, setDetail] = useState(s?.detail ?? "");
  const [contact, setContact] = useState(s?.contactInfo ?? "");
  const [autoContact, setAutoContact] = useState<string>();
  const [note, setNote] = useState(s?.note ?? "");
  const [time, setTime] = useState(s?.startTime ?? "");
  const [status, setStatus] = useState<ServiceStatus>(s?.status ?? "PENDING");
  const [self, setSelf] = useState(!!s?.selfBooked);
  const [hint, setHint] = useState("");

  const product = products.find((p) => p.id === productId);
  const nights = date && checkOut && checkOut > date ? hotelNights(date, checkOut) : 0;
  const total = (byRoom ? num(qty) * (nights || 1) : num(qty)) * (Number(price) || 0);

  /** Giá vốn theo ngày: giá riêng của NCC → giá chuẩn */
  const priceAt = (p: Product, sid: string | undefined, d: string) => {
    const ps = prices.get(p.id) ?? [];
    const day = d || base.defaultDate;
    const own = sid && !p.supplierId && !guideIdOf(sid) ? supplierPriceFor(ps, p, sid, day, base.pax, base.oldPct) : undefined;
    return { row: own ?? effectivePrice(ps, p.unit, day, base.pax, { oldPct: base.oldPct }), own: !!own, day };
  };
  /** Phòng / đêm ở nhiều đêm: giá bình quân các đêm (cuối tuần, giao mùa) */
  const applyPrice = (p: Product, sid: string | undefined, d: string, n = nights) => {
    const days = p.unit === "ROOM_NIGHT" ? Array.from({ length: Math.max(1, n) }, (_, i) => priceAt(p, sid, addDays(d || base.defaultDate, i))) : [priceAt(p, sid, d)];
    const miss = days.find((x) => !x.row);
    if (miss) { setHint(`Chưa có giá cho ngày ${fmtDate(miss.day)}, nhập tay`); return; }
    const { own, day } = days[0];
    const row = days[0].row!;
    const costs = days.map((x) => priceVnd(x.row!, base.usdRate));
    const v = String(Math.round(costs.reduce((t, c) => t + c, 0) / costs.length));
    setPrice(v);
    setAuto(v);
    const olds = days.flatMap((x) => (x.row!.oldYear ? [x.row!.oldYear] : []));
    const oldText = olds.length ? ` · giá ${Math.min(...olds)}, chưa có giá mới` : "";
    if (costs.some((c) => c !== costs[0])) { setHint(`Giá ${own ? "NCC" : "danh mục"} bình quân ${days.length} đêm từ ${fmtDate(day)} (từng đêm: ${costs.map((c) => money(c)).join(" · ")})${oldText}`); return; }
    setHint(`Giá ${own ? "NCC" : "danh mục"} ${SEASON_LABEL[row.season].toLowerCase()} ngày ${fmtDate(day)}${row.currency === "USD" ? `: ${row.cost} USD` : ""} / ${UNIT_LABEL[p.unit]}${oldText}`);
  };
  const priceFree = !price || price === auto;
  const fillContact = (sid: string | undefined) => {
    const c = suppliers.find((x) => x.id === sid)?.contact ?? "";
    if (!contact.trim() || contact === autoContact) { setContact(c); setAutoContact(c); }
  };

  const pick = (p: Product) => {
    // Không xoá chữ sales đã ghi: nội dung cũ chuyển vào ghi chú
    const old = s?.description.trim();
    if (old && !s?.productId && old !== p.name && !note.includes(`Yêu cầu: ${old}`)) setNote(note ? `Yêu cầu: ${old} · ${note}` : `Yêu cầu: ${old}`);
    setName(p.name);
    setProductId(p.id);
    if (p.vehicle && !detail.trim()) setDetail(p.vehicle);
    // Tính theo chiếc (thuyền 2 khách): số lượng đang là số khách mặc định → số chiếc
    // Đổi dịch vụ qua lại: số đang đúng số tự tính của dịch vụ trước thì tính lại theo dịch vụ mới
    const unitsFor = (x?: Product) => numText(Math.ceil(base.pax / Math.max(1, x?.perPax ?? 1)));
    const byUnit = (x?: Product) => !!x?.perPax && x.perPax > 1;
    if ((byUnit(p) || byUnit(product)) && (qty === numText(base.pax) || qty === unitsFor(product))) setQty(byUnit(p) || ["PAX", "TICKET", "MEAL"].includes(p.unit) ? unitsFor(p) : "1");
    const sup = suppliers.find((x) => x.id === defaultSupplierFor(p, loaded?.supplierProducts ?? []));
    if (sup) {
      pickSupplierIn(root.current?.form, sup);
      setPayee(sup.id);
      fillContact(sup.id);
    }
    applyPrice(p, sup?.id ?? payee, date);
  };
  const pickPayee = (sid: string) => {
    setPayee(sid);
    fillContact(sid);
    if (guideIdOf(sid) && category === "GUIDE" && !name.trim()) setName(`Guide ${suppliers.find((x) => x.id === sid)?.name ?? ""}`.trim());
    const rate = loaded?.guideRates[guideIdOf(sid) ?? ""];
    if (product && !product.supplierId && priceFree) applyPrice(product, sid, date);
    else if (category === "GUIDE" && rate && priceFree) { setPrice(String(rate)); setAuto(String(rate)); setHint("Công / ngày trong danh bạ guide"); }
  };
  const changeDate = (d: string) => {
    // Dời check-in: giữ số đêm
    if (hotel && nights && d) setCheckOut(addDays(d, nights));
    setDate(d);
    if (product && auto !== undefined && price === auto) applyPrice(product, payee, d);
  };

  const changeCheckOut = (d: string) => {
    setCheckOut(d);
    if (product && auto !== undefined && price === auto && date && d > date) applyPrice(product, payee, date, hotelNights(date, d));
  };

  const guide = category === "GUIDE" && !!guideIdOf(payee) && !self;
  const more = (["note", "vat", "depositDue", ...(spec.ref ? [] : ["bookingRef"]), ...(spec.contact ? [] : ["contactInfo"])] as const).filter((k) => s?.[k as keyof OpsService]).length;
  const refField = <Field label={spec.ref ?? "Code booking NCC"} htmlFor="bookingRef"><Input id="bookingRef" name="bookingRef" defaultValue={s?.bookingRef} /></Field>;
  const contactField = <Field label={spec.contact ?? "Liên hệ"} htmlFor="contactInfo"><Input id="contactInfo" name="contactInfo" value={contact} onChange={(ev) => setContact(ev.target.value)} /></Field>;

  return (
    <>
      <input ref={root} type="hidden" name="category" value={category} />
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="selfBookedField" value="1" />
      {/* Giá trị lúc mở form: NCC trả lời trong lúc đang sửa thì ô không đụng tới giữ bản mới */}
      {s && <><input type="hidden" name="statusWas" value={s.status} /><input type="hidden" name="bookingRefWas" value={s.bookingRef ?? ""} /><input type="hidden" name="holdUntilWas" value={s.holdUntil ?? ""} /></>}
      <Field
        label={`${spec.name} *`} htmlFor="description" error={e.description} className="sm:col-span-2"
        hint={product ? <>Từ danh mục{product.vehicle ? ` · ${product.vehicle}` : ""} · <button type="button" className="underline" onClick={() => { setProductId(""); setHint(""); setAuto(undefined); }}>Bỏ liên kết</button></> : undefined}
      >
        <CatalogInput value={name} onChange={setName} onPick={pick} products={products} data={loaded} placeholder={spec.placeholder} cityId={base.cityOfDate?.[date]} />
      </Field>

      {category !== "CANCELLATION" && (
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="selfBooked" checked={self} onChange={(ev) => setSelf(ev.target.checked)} className="size-4 accent-primary" />
          <span>Khách tự đặt <span className="text-muted-foreground">(không đặt NCC, không tính tiền)</span></span>
        </label>
      )}
      {e.selfBooked && <p className="text-xs text-destructive sm:col-span-2">{e.selfBooked}</p>}

      <div className={cn(self && "hidden")}>
        <Field label={spec.payee ?? (GUIDE_PAYEE_CATEGORIES.includes(category) ? "Nhà cung cấp / guide" : "Nhà cung cấp")} htmlFor="supplierName" error={e.supplierName}>
          <SupplierPicker options={suppliers} types={SERVICE_SUPPLIER_TYPES[category] ?? []} defaultId={s ? payeeKey(s) : undefined} defaultName={s?.supplierName} canCreate={base.canCreateSupplier} error={e.supplierName} onPick={pickPayee} />
        </Field>
      </div>
      {spec.detail && (
        <Field label={spec.detail} htmlFor="detail"><Input id="detail" name="detail" value={detail} onChange={(ev) => setDetail(ev.target.value)} placeholder={spec.detailHint} /></Field>
      )}

      <Field label={spec.date} htmlFor="date" error={e.date}><Input id="date" name="date" type="date" value={date} onChange={(ev) => changeDate(ev.target.value)} /></Field>
      {hotel && (
        <Field label="Check-out" htmlFor="checkOut" error={e.checkOut} hint={nights ? `${nights} đêm` : checkOut && date ? "Check-out phải sau check-in" : undefined}>
          <Input id="checkOut" name="checkOut" type="date" min={date ? addDays(date, 1) : undefined} value={checkOut} onChange={(ev) => changeCheckOut(ev.target.value)} />
        </Field>
      )}
      {!hotel && category !== "CANCELLATION" && (
        <Field label="Giờ" htmlFor="startTime" error={e.startTime} hint={category === "TRANSPORT" || category === "VISA" ? base.flightOfDate?.[date] : undefined}>
          <Input id="startTime" name="startTime" inputMode="numeric" autoComplete="off" placeholder="08:30" value={time} onChange={(ev) => setTime(ev.target.value)} />
        </Field>
      )}
      <Field label={hotel && !byRoom ? "Phòng × đêm" : spec.qty} htmlFor={byRoom ? "units" : "quantity"} error={e.units ?? e.quantity} info={hotel && !byRoom ? "Số lượng cũ không chia hết cho số đêm nên giữ nguyên cách ghi phòng × đêm" : undefined}>
        <Input id={byRoom ? "units" : "quantity"} name={byRoom ? "units" : "quantity"} inputMode="decimal" value={qty} onChange={(ev) => setQty(ev.target.value.replace(/[^\d.,]/g, ""))} />
      </Field>
      <div className={cn(self && "hidden")}>
        <Field label={hotel ? "Giá / phòng / đêm" : "Đơn giá"} htmlFor="unitPrice" error={e.unitPrice} hint={hint || undefined}>
          <MoneyInput id="unitPrice" name="unitPrice" value={price} onChange={setPrice} placeholder="0" />
        </Field>
      </div>
      {spec.ref && refField}
      {spec.contact && !self && contactField}
      {category === "TRANSPORT" && !self && <Field label="Lái xe" htmlFor="driverInfo" info="Tên, SĐT, biển số. Khách thấy ở xác nhận cuối, guide thấy ở phiếu guide."><Input id="driverInfo" name="driverInfo" defaultValue={s?.driverInfo} placeholder="Anh Dũng 0912… · 30A-123.45" /></Field>}
      <div className={cn("space-y-1.5", self && "hidden")}>
        <Field label="Tình trạng" htmlFor="status">
          <NativeSelect id="status" name="status" value={status} onChange={(ev) => setStatus(ev.target.value as ServiceStatus)}>
            {SERVICE_STATUSES.map((x) => <option key={x} value={x}>{SERVICE_STATUS_LABEL[x]}</option>)}
          </NativeSelect>
        </Field>
      </div>
      <div className={cn((status !== "ON_HOLD" || self) && "hidden")}>
        <Field label="NCC giữ chỗ đến" htmlFor="holdUntil"><Input id="holdUntil" name="holdUntil" type="date" defaultValue={s?.holdUntil} /></Field>
      </div>

      {!self && total > 0 && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm tabular-nums sm:col-span-2" aria-live="polite">
          {byRoom ? `${qty} phòng × ${nights || 1} đêm` : `${qty}`} × {money(Number(price) || 0)} = <b>{money(total)}</b>
          {byRoom && !nights && <span className="text-amber-700"> · chưa có check-out, đang tính 1 đêm</span>}
        </p>
      )}

      {guide && (!s || payeeKey(s) !== payee) && (
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="assignGuide" defaultChecked className="size-4 accent-primary" /> Phân công guide này vào lịch tour theo số ngày trên
        </label>
      )}

      <details className="group/more sm:col-span-2" open={more > 0 || undefined}>
        <summary className="flex cursor-pointer list-none items-center gap-1 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden"><ChevronRight className="size-4 transition-transform group-open/more:rotate-90" /> Thêm chi tiết</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {!spec.detail && <input type="hidden" name="detail" value={detail} />}
          {!spec.ref && refField}
          {!spec.contact && contactField}
          <Field label="Hạn cọc" info="Hết hạn này khi đã trả đủ cọc; phần còn lại theo điều khoản thanh toán của NCC" htmlFor="depositDue"><Input id="depositDue" name="depositDue" type="date" defaultValue={s?.depositDue} /></Field>
          <Field label="VAT" htmlFor="vat">
            <NativeSelect id="vat" name="vat" defaultValue={s?.vat ?? ""}>
              <option value="">— Chưa rõ —</option>
              {VAT_OPTIONS.map((v) => <option key={v} value={v}>{VAT_LABEL[v]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Ghi chú" htmlFor="note" className="sm:col-span-2"><Input id="note" name="note" value={note} onChange={(ev) => setNote(ev.target.value)} /></Field>
        </div>
      </details>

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
  );
}

const MAX = 30;
/** Ô tên dịch vụ kiêm ô tìm danh mục: gõ tên / hạng phòng / thành phố / NCC (không dấu cũng được); không chọn gợi ý thì là chữ gõ tay */
function CatalogInput({ value, onChange, onPick, products, data, placeholder, cityId }: {
  value: string; onChange: (v: string) => void; onPick: (p: Product) => void; products: Product[]; data: OpsCatalogData | null | undefined; placeholder: string; cityId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  const [hi, setHi] = useState(-1);
  const list = useRef<HTMLUListElement>(null);
  const index = useMemo(() => {
    const city = new Map((data?.cities ?? []).map((c) => [c.id, c]));
    const sup = new Map((data?.suppliers ?? []).map((x) => [x.id, x.name]));
    return products.filter((p) => p.active).map((p) => {
      const cs = (p.cityIds ?? []).map((id) => city.get(id)).filter((c) => !!c);
      const supplier = p.supplierId ? sup.get(p.supplierId) : undefined;
      return { p, city: cs.map((c) => c.name).join(", "), supplier, name: cityNorm(p.name), hay: ` ${cityNorm([p.name, p.vehicle, p.optionLabel, p.nameEn, supplier].filter(Boolean).join(" "))} ${cs.map((c) => c.terms).join(" ")}` };
    });
  }, [products, data]);
  const { rows, count } = useMemo(() => {
    if (!open) return { rows: [], count: 0 };
    const words = typed ? cityNorm(value).split(" ").filter(Boolean) : [];
    const hit = index.filter((x) => words.every((w) => x.hay.includes(w)));
    const q = words.join(" ");
    const rank = (x: (typeof index)[number]) => (cityId && x.p.cityIds?.includes(cityId) ? 0 : 2) + (q && x.name.startsWith(q) ? 0 : 1);
    return { rows: hit.map((x) => ({ x, r: rank(x) })).sort((a, b) => a.r - b.r || a.x.name.localeCompare(b.x.name)).slice(0, MAX).map(({ x }) => x), count: hit.length };
  }, [open, typed, value, index, cityId]);
  const choose = (p: Product) => { onPick(p); setOpen(false); setTyped(false); setHi(-1); };
  const move = (d: number) => {
    const n = rows.length;
    const i = hi < 0 ? (d > 0 ? 0 : n - 1) : (hi + d + n) % n;
    setHi(i);
    list.current?.children[i]?.scrollIntoView({ block: "nearest" });
  };
  return (
    <div className="relative">
      <Input
        id="description" name="description" required autoComplete="off" role="combobox" aria-expanded={open && rows.length > 0} aria-controls="catalog-list" aria-autocomplete="list"
        value={value} placeholder={placeholder}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { onChange(e.target.value); setTyped(true); setOpen(true); setHi(-1); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) { setOpen(true); return; }
          if (!open || !rows.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
          else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
          else if (e.key === "Enter" && hi >= 0) { e.preventDefault(); choose(rows[hi].p); }
          else if (e.key === "Escape") { e.stopPropagation(); setOpen(false); }
        }}
      />
      {open && data === undefined && <p className="absolute z-50 mt-1 w-full rounded-md border bg-popover p-2 text-sm text-muted-foreground shadow-md">Đang tải danh mục…</p>}
      {open && rows.length > 0 && (
        <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover text-sm shadow-md">
          <ul ref={list} id="catalog-list" role="listbox" aria-label="Dịch vụ trong danh mục" className="max-h-64 overflow-auto p-1">
            {rows.map(({ p, city, supplier }, i) => (
              <li key={p.id} role="option" aria-selected={i === hi} className={cn("cursor-pointer rounded px-2 py-1.5", i === hi && "bg-accent")} onMouseDown={(e) => { e.preventDefault(); choose(p); }} onMouseEnter={() => setHi(i)}>
                <div className="font-medium">{p.name}</div>
                <div className="text-xs text-muted-foreground empty:hidden">{[p.vehicle, city, supplier && !p.name.includes(supplier) ? supplier : undefined].filter(Boolean).join(" · ")}</div>
              </li>
            ))}
          </ul>
          {count > rows.length && <p className="border-t px-3 py-1.5 text-xs text-muted-foreground">Còn {(count - rows.length).toLocaleString("vi-VN")} dịch vụ khác, gõ thêm để lọc</p>}
        </div>
      )}
    </div>
  );
}

/** Nút "+ Thêm" ở tiêu đề từng loại: mở thẳng form của loại đó */
export function AddServiceButton({ category, named, ...props }: Omit<ServiceDialogProps, "open" | "onOpenChange" | "s"> & { /** Ghi tên loại trên nút thay chữ "Thêm" */ named?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-primary print:hidden" aria-label={`Thêm ${SERVICE_CATEGORY_LABEL[category]}`} onClick={() => setOpen(true)}><Plus className="size-3.5" /> {named ? SERVICE_CATEGORY_LABEL[category] : "Thêm"}</Button>
      {open && <ServiceDialog {...props} category={category} open onOpenChange={setOpen} />}
    </>
  );
}
