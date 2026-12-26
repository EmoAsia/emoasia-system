"use client";

import { parsePolicy, policyLabel, type CancelTier } from "@/lib/domain/cancel-policy";
import { InfoTip } from "@/components/info-tip";
import { confirmDialog } from "@/components/confirm-dialog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { BadgeCheck, Link2, Mail, MessageCircle, Pencil, Phone, Plus, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { movePrepaid } from "@/app/actions/finance";
import { ActionDialog } from "@/components/action-dialog";
import { DataTable } from "@/components/data-table";
import { Field, NativeSelect } from "@/components/form-field";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { MethodSelect } from "@/components/method-select";
import { MoneyInput } from "@/components/money-input";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import {
  deleteBank, deleteContact, deleteContract, linkFreeTextSupplier, saveBank, saveContact, saveContract, saveSupplier, setSupplierStatus, verifyBank,
} from "@/app/actions/suppliers";
import type { Supplier } from "@/lib/domain/catalog";
import { waDigits } from "@/lib/domain/message";
import {
  CONTACT_ROLES, CONTACT_ROLE_LABEL, PAYMENT_METHODS, PAYMENT_METHOD_LABEL, SUPPLIER_STATUSES, SUPPLIER_STATUS_LABEL, SUPPLIER_TABS, SUPPLIER_TYPES, SUPPLIER_TYPE_LABEL,
  type SupplierContact, type SupplierContract, type SupplierStatus, type SupplierType,
} from "@/lib/domain/suppliers";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { OtherTabs, type TabNames } from "../catalog/rate-tables";

export type CityOpt = { id: string; label: string };
type Tone = "gray" | "blue" | "green" | "amber" | "red" | "violet";
export const STATUS_TONE: Record<SupplierStatus, Tone> = { DRAFT: "amber", ACTIVE: "green", INACTIVE: "gray", BLOCKED: "red" };

export function StatusBadge({ s }: { s: SupplierStatus }) {
  return <ToneBadge t={STATUS_TONE[s]}>{SUPPLIER_STATUS_LABEL[s]}</ToneBadge>;
}

// ---------------- Danh sách ----------------

export interface SupplierRow {
  id: string;
  code: string;
  name: string;
  types: SupplierType[];
  type: string;
  city: string;
  /** Hạng sao ("4") hoặc "" */
  star: string;
  status: SupplierStatus;
  contact: string;
  contactSub: string;
  products: number;
  contract: string;
  contractTone?: Tone;
  terms: string;
  due: number;
  overdue: number;
  missing: string;
  unverified: boolean;
}

const TAB_TYPES = new Map(SUPPLIER_TABS.map((t) => [t.key, t.types]));
/** "Xem giá": khách sạn / tàu → danh mục giá lọc theo tên; nhà xe → biểu giá xe; còn lại → tab dịch vụ của hồ sơ */
const priceHref = (tab: string, r: SupplierRow) =>
  tab === "transport" ? `/suppliers/${r.id}?tab=transport` : tab === "hotels" || tab === "cruises" ? `/catalog?tab=${tab}&q=${encodeURIComponent(r.name)}` : `/suppliers/${r.id}?tab=services`;

/** Điện thoại: 1 NCC 1 thẻ */
function SupplierCard({ r, showDebt }: { r: SupplierRow; showDebt: boolean }) {
  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/suppliers/${r.id}`} className="block truncate font-medium hover:underline">{r.name}</Link>
          <div className="truncate text-xs text-muted-foreground">{[r.city, r.star && `${r.star} sao`, r.code].filter(Boolean).join(" · ")}</div>
        </div>
        {r.status !== "ACTIVE" && <span className="shrink-0"><StatusBadge s={r.status} /></span>}
      </div>
      {r.contact && <div className="truncate text-muted-foreground">{[r.contact, r.contactSub].filter(Boolean).join(" · ")}</div>}
      {r.missing && <div className="text-xs text-amber-700">Thiếu {r.missing}</div>}
      {showDebt && r.due > 0 && (
        <div className="flex justify-between gap-3 border-t pt-2 tabular-nums">
          <span className={cn(r.overdue > 0 && "font-medium text-rose-700")}>Còn phải trả {money(r.due)}</span>
          {r.unverified && <span className="shrink-0 text-xs text-amber-700">TK chưa xác minh</span>}
        </div>
      )}
    </div>
  );
}

export function SuppliersTable({ rows, cities, tab, others, initialQ, showDebt = true }: { showDebt?: boolean; rows: SupplierRow[]; cities: string[]; tab: string; others: TabNames[]; initialQ?: string }) {
  const types = TAB_TYPES.get(tab) ?? [];
  const rated = tab === "hotels" || tab === "cruises";
  const columns: ColumnDef<SupplierRow, unknown>[] = [
    {
      accessorKey: "name",
      header: "Nhà cung cấp",
      meta: { label: "Nhà cung cấp" },
      enableHiding: false,
      cell: ({ row: { original: r } }) => (
        <div className="min-w-56">
          <Link href={`/suppliers/${r.id}`} className="font-medium hover:underline">{r.name}</Link>
          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            <span className="font-mono">{r.code}</span>
            {r.types.filter((t) => types.length > 1 || !types.includes(t)).map((t) => <span key={t} className="rounded bg-muted px-1.5 py-px">{SUPPLIER_TYPE_LABEL[t]}</span>)}
            {r.star && <span className="rounded bg-muted px-1.5 py-px">{r.star} sao</span>}
            {r.status !== "ACTIVE" && <StatusBadge s={r.status} />}
          </div>
          {r.missing && <div className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">Thiếu {r.missing}</div>}
        </div>
      ),
    },
    { accessorKey: "city", header: "Thành phố", meta: { label: "Thành phố" }, cell: ({ getValue }) => (getValue() as string) || <span className="text-muted-foreground">—</span> },
    {
      accessorKey: "contact",
      header: "Liên hệ đặt dịch vụ",
      meta: { label: "Liên hệ" },
      cell: ({ row: { original: r } }) => (r.contact ? <div className="min-w-36">{r.contact}<div className="text-xs text-muted-foreground">{r.contactSub}</div></div> : <span className="text-muted-foreground">—</span>),
    },
    {
      accessorKey: "products", header: tab === "hotels" ? "Loại phòng" : tab === "cruises" ? "Loại cabin" : "Giá", meta: { label: "Giá", align: "right" },
      cell: ({ row: { original: r } }) => (
        <div className="whitespace-nowrap">
          {rated && <span className="tabular-nums">{r.products}</span>}
          {(!rated || r.products > 0) && <Link href={priceHref(tab, r)} className={rated ? "block text-xs font-medium text-primary hover:underline" : "text-sm font-medium text-primary hover:underline"}>Xem giá</Link>}
        </div>
      ),
    },
    {
      accessorKey: "contract",
      header: "Hợp đồng",
      meta: { label: "Hợp đồng" },
      cell: ({ row: { original: r } }) => (r.contract ? (r.contractTone ? <ToneBadge t={r.contractTone}>{r.contract}</ToneBadge> : <span className="whitespace-nowrap">{r.contract}</span>) : <span className="text-muted-foreground">—</span>),
    },
    { accessorKey: "terms", header: "Thanh toán", meta: { label: "Thanh toán" }, cell: ({ getValue }) => <span className="text-sm text-muted-foreground">{(getValue() as string) || "—"}</span> },
    {
      accessorKey: "due",
      header: "Còn phải trả",
      meta: { label: "Còn phải trả", align: "right" },
      cell: ({ row: { original: r } }) =>
        r.due > 0 ? (
          <div className="tabular-nums">
            <span className={r.overdue > 0 ? "font-semibold text-rose-700" : ""}>{money(r.due)}</span>
            {r.overdue > 0 && <div className="text-xs text-rose-700">quá hạn {money(r.overdue)}</div>}
            {r.unverified && <div className="text-xs text-amber-700 dark:text-amber-300">TK chưa xác minh</div>}
          </div>
        ) : <span className="text-muted-foreground">0</span>,
    },
    { accessorKey: "type", header: "Loại", meta: { label: "Loại" }, cell: () => null, filterFn: (row, _id, v) => v === undefined || v === "__all" || row.original.types.includes(v as SupplierType) },
    { accessorKey: "status", header: "Trạng thái", meta: { label: "Trạng thái" }, cell: () => null },
    { accessorKey: "star", header: "Hạng sao", meta: { label: "Hạng sao" }, cell: () => null },
  ];
  return (
    <DataTable
      storageKey={`suppliers-${tab}`}
      initialQuery={initialQ}
      searchNote={(q) => <OtherTabs q={q} others={others} base="/suppliers" />}
      columns={showDebt ? columns : columns.filter((c) => (c as { accessorKey?: string }).accessorKey !== "due")}
      data={rows}
      rowHref={(r) => `/suppliers/${r.id}`}
      mobileCard={(r) => <SupplierCard r={r} showDebt={showDebt} />}
      searchText={(r) => `${r.name} ${r.code} ${r.contact} ${r.contactSub} ${r.city} ${r.types.map((t) => SUPPLIER_TYPE_LABEL[t]).join(" ")}`}
      searchPlaceholder="Tìm tên, mã, SĐT…"
      initialHidden={{ type: false, status: false, star: false }}
      initialSorting={[{ id: "name", desc: false }]}
      facets={[
        ...(types.length > 1 ? [{ columnId: "type", label: "Loại", options: types.map((t) => ({ value: t as string, label: SUPPLIER_TYPE_LABEL[t] })) }] : []),
        { columnId: "city", label: "Thành phố", options: cities.map((c) => ({ value: c, label: c })) },
        { columnId: "status", label: "Trạng thái", options: SUPPLIER_STATUSES.map((s) => ({ value: s, label: SUPPLIER_STATUS_LABEL[s] })) },
        ...(rated ? [{ columnId: "star", label: "Hạng sao", options: ["2", "3", "4", "5", "6"].map((n) => ({ value: n, label: `${n} sao` })) }] : []),
      ]}
    />
  );
}

// ---------------- Form NCC ----------------

export function SupplierDialog({ s, cities, canStatus, canCode, trigger }: { s?: Supplier; cities: CityOpt[]; canStatus: boolean; canCode: boolean; trigger?: React.ReactNode }) {
  const types = new Set(s?.types?.length ? s.types : []);
  return (
    <ActionDialog
      trigger={trigger ?? (s ? <Button variant="outline" size="sm"><Pencil /> Sửa thông tin</Button> : <Button size="sm"><Plus /> Thêm NCC</Button>)}
      title={s ? `Sửa: ${s.name}` : "Thêm nhà cung cấp"}
      info={!s && !canStatus ? "NCC bạn tạo ở trạng thái Nháp — Ops Manager / Quản lý duyệt sau." : undefined}
      action={saveSupplier.bind(null, s?.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên giao dịch *" htmlFor="name" error={e.name} className="sm:col-span-2">
            <Input id="name" name="name" defaultValue={s?.name} />
          </Field>
          <fieldset className="space-y-1.5 sm:col-span-2">
            <legend className="text-sm font-medium">Loại *</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {SUPPLIER_TYPES.map((t) => (
                <label key={t} className="flex items-center gap-2 text-sm">
                  <Checkbox name="types" value={t} defaultChecked={types.has(t)} /> {SUPPLIER_TYPE_LABEL[t]}
                </label>
              ))}
            </div>
            {e.types && <p className="text-xs text-destructive">{e.types}</p>}
          </fieldset>
          <Field label="Mã" htmlFor="code" error={e.code} info="Mã ổn định dùng cho import / xuất Excel. Để trống: tự gợi ý từ loại, thành phố và tên.">
            <Input id="code" name="code" defaultValue={s?.code} disabled={!!s && !canCode} className="font-mono uppercase" placeholder="TRN-HANOI-TEN" />
          </Field>
          <Field label="Thành phố" htmlFor="cityId">
            <NativeSelect id="cityId" name="cityId" defaultValue={s?.cityId ?? ""}>
              <option value="">—</option>
              {cities.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </NativeSelect>
          </Field>
          {canStatus && (
            <Field label="Trạng thái" htmlFor="status">
              <NativeSelect id="status" name="status" defaultValue={s?.status ?? "ACTIVE"}>
                {SUPPLIER_STATUSES.map((x) => <option key={x} value={x}>{SUPPLIER_STATUS_LABEL[x]}</option>)}
              </NativeSelect>
            </Field>
          )}
          <Field label="Hạng sao" htmlFor="star" error={e.star} info="Khách sạn / du thuyền: hạng sao chính thức, dùng để chọn khách sạn theo hạng khi tính giá.">
            <NativeSelect id="star" name="star" defaultValue={s?.star ?? ""}>
              <option value="">—</option>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} sao</option>)}
            </NativeSelect>
          </Field>
          <Field label="Đánh giá (1–5)" htmlFor="rating" error={e.rating}>
            <Input id="rating" name="rating" type="number" min={1} max={5} defaultValue={s?.rating} />
          </Field>
          <Field label="Tên pháp lý" htmlFor="legalName"><Input id="legalName" name="legalName" defaultValue={s?.legalName} /></Field>
          <Field label="Mã số thuế" htmlFor="taxCode"><Input id="taxCode" name="taxCode" defaultValue={s?.taxCode} /></Field>
          <Field label="Địa chỉ" htmlFor="address" className="sm:col-span-2"><Input id="address" name="address" defaultValue={s?.address} /></Field>
          <Field label="Website" htmlFor="website"><Input id="website" name="website" defaultValue={s?.website} /></Field>
          <Field label="Tiền tệ" htmlFor="currency">
            <NativeSelect id="currency" name="currency" defaultValue={s?.currency ?? "VND"}><option>VND</option><option>USD</option></NativeSelect>
          </Field>
          <Field label="Thanh toán" htmlFor="paymentMethod" info="Dùng để tính hạn trả NCC ở Trả nhà cung cấp và công nợ.">
            <NativeSelect id="paymentMethod" name="paymentMethod" defaultValue={s?.paymentMethod ?? ""}>
              <option value="">—</option>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABEL[m]}</option>)}
            </NativeSelect>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Số ngày" htmlFor="paymentDays" error={e.paymentDays} info="Trả trước: trước ngày dùng. Trả sau dịch vụ: sau ngày dùng xong (khách sạn: ngày trả phòng). Cuối tháng: sau ngày cuối tháng dùng xong.">
              <Input id="paymentDays" name="paymentDays" type="number" min={0} defaultValue={s?.paymentDays} />
            </Field>
            <Field label="Cọc %" htmlFor="depositPct" error={e.depositPct}>
              <Input id="depositPct" name="depositPct" type="number" min={0} max={100} step="any" defaultValue={s?.depositPct} />
            </Field>
          </div>
          <CancelPolicyField tiers={s?.cancelPolicy} error={e.cancelPolicy} />
          <Field label="Ghi chú thanh toán" htmlFor="paymentTerms" className="sm:col-span-2"><Input id="paymentTerms" name="paymentTerms" defaultValue={s?.paymentTerms} /></Field>
          <Field label="Ghi chú" htmlFor="note" className="sm:col-span-2"><Textarea id="note" name="note" rows={2} defaultValue={s?.note} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

/** Mốc huỷ: còn dưới N ngày tới ngày dùng → mất % thành tiền */
function CancelPolicyField({ tiers, error }: { tiers?: CancelTier[] | null; error?: string }) {
  const [rows, setRows] = useState(() => (tiers ?? []).map((t) => ({ under: String(t.under), pct: String(t.pct) })));
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const value = rows.filter((r) => r.under.trim() || r.pct.trim()).map((r) => `${r.under.trim()}:${r.pct.trim().replace(",", ".")}`).join(",");
  const parsed = parsePolicy(value);
  return (
    <fieldset className="space-y-2 sm:col-span-2">
      <legend className="flex items-center gap-1 text-sm font-medium">Chính sách huỷ<InfoTip>Hộp huỷ dịch vụ tự tính phí theo mốc này: đếm ngày từ hôm huỷ tới ngày dùng, nhân % với thành tiền, sửa lại được. Để trống thì hộp huỷ điền số đã trả.</InfoTip></legend>
      <input type="hidden" name="cancelPolicy" value={value} />
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-1.5 text-sm whitespace-nowrap">
          <span>Còn dưới</span>
          <Input aria-label={`Số ngày, mốc ${i + 1}`} inputMode="numeric" className="h-8 w-14 px-2" value={r.under} onChange={(e) => set(i, { under: e.target.value })} />
          <span>ngày, phí</span>
          <Input aria-label={`Phí %, mốc ${i + 1}`} inputMode="decimal" className="h-8 w-14 px-2" value={r.pct} onChange={(e) => set(i, { pct: e.target.value })} />
          <span>%</span>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={`Xoá mốc ${i + 1}`} onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}><Trash2 className="size-3.5" /></Button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant="outline" size="sm" onClick={() => setRows((rs) => [...rs, { under: "", pct: "" }])}><Plus /> Thêm mốc</Button>
        {rows.length > 0 && <span className={cn("text-xs", "error" in parsed ? "text-amber-700" : "text-muted-foreground")}>{"error" in parsed ? parsed.error : policyLabel(parsed.tiers)}</span>}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </fieldset>
  );
}

export function StatusMenu({ id, status }: { id: string; status: SupplierStatus }) {
  const router = useRouter();
  const [pending, start] = useRun();
  const set = (st: SupplierStatus) =>
    start(async () => {
      const r = await setSupplierStatus(id, st);
      if (r.error) toast.error(r.error);
      else { toast.success(`Đã chuyển: ${SUPPLIER_STATUS_LABEL[st]}`); router.refresh(); }
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="outline" size="sm" disabled={pending}>Trạng thái: {SUPPLIER_STATUS_LABEL[status]}</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {SUPPLIER_STATUSES.filter((s) => s !== status).map((s) => <DropdownMenuItem key={s} onSelect={() => set(s)}>{s === "ACTIVE" && status === "DRAFT" ? "Duyệt — Đang dùng" : SUPPLIER_STATUS_LABEL[s]}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------- Người liên hệ ----------------

export function ContactDialog({ supplierId, c }: { supplierId: string; c?: SupplierContact }) {
  return (
    <ActionDialog
      trigger={c ? <Button variant="ghost" size="icon" aria-label={`Sửa ${c.name}`}><Pencil /></Button> : <Button variant="outline" size="sm"><Plus /> Thêm</Button>}
      title={c ? `Sửa: ${c.name}` : "Thêm người liên hệ"}
      action={saveContact.bind(null, supplierId, c?.id ?? null)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên *" htmlFor="c-name" error={e.name}><Input id="c-name" name="name" defaultValue={c?.name} /></Field>
          <Field label="Vai trò" htmlFor="c-role">
            <NativeSelect id="c-role" name="role" defaultValue={c?.role ?? "RESERVATION"}>
              {CONTACT_ROLES.map((r) => <option key={r} value={r}>{CONTACT_ROLE_LABEL[r]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Điện thoại" htmlFor="c-phone"><Input id="c-phone" name="phone" defaultValue={c?.phone} /></Field>
          <Field label="WhatsApp" htmlFor="c-wa"><Input id="c-wa" name="whatsapp" defaultValue={c?.whatsapp} /></Field>
          <Field label="Email" htmlFor="c-email" error={e.email} className="sm:col-span-2"><Input id="c-email" name="email" type="email" defaultValue={c?.email} /></Field>
          <Field label="Ghi chú" htmlFor="c-note" className="sm:col-span-2"><Input id="c-note" name="note" defaultValue={c?.note} /></Field>
          <div className="flex items-center gap-2 sm:col-span-2"><Checkbox id="c-primary" name="isPrimary" defaultChecked={c?.isPrimary} /><Label htmlFor="c-primary">Liên hệ chính</Label></div>
        </>
      )}
    </ActionDialog>
  );
}

export function ContactRow({ supplierId, c, canEdit }: { supplierId: string; c: SupplierContact; canEdit: boolean }) {
  const router = useRouter();
  const wa = waDigits(c.whatsapp, "VN");
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2">
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex flex-wrap items-center gap-1.5 font-medium">{c.name}<ToneBadge t={c.isPrimary ? "blue" : "gray"}>{CONTACT_ROLE_LABEL[c.role]}{c.isPrimary ? " · chính" : ""}</ToneBadge></div>
        <div className="text-xs text-muted-foreground">{[c.phone, c.email, c.note].filter(Boolean).join(" · ") || "—"}</div>
      </div>
      {c.phone && <Button asChild variant="outline" size="sm"><a href={`tel:${c.phone.replace(/\s+/g, "")}`}><Phone /> Gọi</a></Button>}
      {wa && <Button asChild variant="outline" size="sm"><a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer"><MessageCircle /> WhatsApp</a></Button>}
      {c.email && <Button asChild variant="outline" size="sm"><a href={`mailto:${c.email}`}><Mail /> Email</a></Button>}
      {canEdit && <ContactDialog supplierId={supplierId} c={c} />}
      {canEdit && (
        <Button variant="ghost" size="icon" aria-label={`Xoá ${c.name}`} onClick={async () => { if (await confirmDialog(`Xoá liên hệ ${c.name}?`, "Xoá")) { await deleteContact(supplierId, c.id); router.refresh(); } }}>
          <Trash2 />
        </Button>
      )}
    </div>
  );
}

// ---------------- Trả trước ----------------

/** Nạp tiền trả trước cho NCC, hoặc ghi NCC chuyển trả lại phần chưa dùng */
export function PrepaidDialog({ supplierId, name, balance, funds, methods, today }: { supplierId: string; name: string; balance: number; funds?: FundOption[]; methods: string[]; today: string }) {
  const [dir, setDir] = useState<"IN" | "OUT">("IN");
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline"><Wallet /> Trả trước</Button>}
      title="Trả trước NCC"
      description={`${name} · đang còn ${money(balance)}đ`}
      info="Chuyển từ quỹ công ty sang tiền để ở NCC — chưa phải chi phí. Chi phí tính ở dịch vụ khi trả bằng quỹ Trả trước."
      action={movePrepaid.bind(null, supplierId)}
      successMessage="Đã ghi"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Loại" htmlFor="direction">
            <NativeSelect id="direction" name="direction" value={dir} onChange={(ev) => setDir(ev.target.value as "IN" | "OUT")}><option value="IN">Nạp trả trước</option>{balance > 0.5 && <option value="OUT">NCC trả lại</option>}</NativeSelect>
          </Field>
          <Field label="Số tiền (VND)" htmlFor="amount" error={e.amount}><MoneyInput id="amount" name="amount" /></Field>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} max={today} /></Field>
          <FundSelect funds={funds} label={dir === "IN" ? "Từ quỹ" : "Vào quỹ"} required />
          {e.accountId && <p className="text-sm text-destructive sm:col-span-2">{e.accountId}</p>}
          <Field label="Phương thức" htmlFor="method"><MethodSelect methods={methods} /></Field>
          <Field label="Nội dung" htmlFor="note"><Input id="note" name="note" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

// ---------------- Ngân hàng ----------------

export interface BankView {
  id: string;
  bankName: string;
  accountNo: string;
  accountName?: string;
  branch?: string;
  currency: "VND" | "USD";
  isDefault: boolean;
  note?: string;
  verified?: string;
  /** Người đang xem xác minh được (không phải người vừa nhập) */
  canVerify: boolean;
}

export function BankDialog({ supplierId, b }: { supplierId: string; b?: BankView }) {
  return (
    <ActionDialog
      trigger={b ? <Button variant="ghost" size="icon" aria-label={`Sửa tài khoản ${b.bankName}`}><Pencil /></Button> : <Button variant="outline" size="sm"><Plus /> Thêm</Button>}
      title={b ? "Sửa tài khoản ngân hàng" : "Thêm tài khoản ngân hàng"}
      description={b?.verified ? "Đổi số tài khoản, ngân hàng hoặc chủ tài khoản sẽ bỏ xác minh." : undefined}
      action={saveBank.bind(null, supplierId, b?.id ?? null)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Ngân hàng *" htmlFor="b-bank" error={e.bankName}><Input id="b-bank" name="bankName" defaultValue={b?.bankName} /></Field>
          <Field label="Chi nhánh" htmlFor="b-branch"><Input id="b-branch" name="branch" defaultValue={b?.branch} /></Field>
          <Field label="Số tài khoản *" htmlFor="b-no" error={e.accountNo}><Input id="b-no" name="accountNo" defaultValue={b?.accountNo} autoComplete="off" /></Field>
          <Field label="Chủ tài khoản" htmlFor="b-name"><Input id="b-name" name="accountName" defaultValue={b?.accountName} /></Field>
          <Field label="Tiền tệ" htmlFor="b-cur"><NativeSelect id="b-cur" name="currency" defaultValue={b?.currency ?? "VND"}><option>VND</option><option>USD</option></NativeSelect></Field>
          <Field label="Ghi chú" htmlFor="b-note"><Input id="b-note" name="note" defaultValue={b?.note} /></Field>
          <div className="flex items-center gap-2 sm:col-span-2"><Checkbox id="b-def" name="isDefault" defaultChecked={b?.isDefault} /><Label htmlFor="b-def">Tài khoản mặc định</Label></div>
        </>
      )}
    </ActionDialog>
  );
}

export function BankActions({ supplierId, b }: { supplierId: string; b: BankView }) {
  const router = useRouter();
  const [pending, start] = useRun();
  return (
    <>
      {!b.verified && !b.canVerify && <span className="text-xs text-muted-foreground">Chờ người khác xác minh</span>}
      {!b.verified && b.canVerify && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { const r = await verifyBank(supplierId, b.id, b.accountNo); if (r.error) toast.error(r.error); else { toast.success("Đã xác minh"); router.refresh(); } })}>
          <BadgeCheck /> Xác minh
        </Button>
      )}
      <BankDialog supplierId={supplierId} b={b} />
      <Button variant="ghost" size="icon" aria-label="Xoá tài khoản" onClick={async () => { if (await confirmDialog("Xoá tài khoản ngân hàng này?", "Xoá")) { await deleteBank(supplierId, b.id); router.refresh(); } }}><Trash2 /></Button>
    </>
  );
}

// ---------------- Hợp đồng ----------------

export function ContractDialog({ supplierId, c }: { supplierId: string; c?: SupplierContract }) {
  return (
    <ActionDialog
      trigger={c ? <Button variant="ghost" size="icon" aria-label={`Sửa hợp đồng ${c.code}`}><Pencil /></Button> : <Button variant="outline" size="sm"><Plus /> Thêm</Button>}
      title={c ? `Sửa hợp đồng ${c.code}` : "Thêm hợp đồng"}
      action={saveContract.bind(null, supplierId, c?.id ?? null)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Mã" htmlFor="k-code" error={e.code} info="Để trống: mã NCC + năm bắt đầu."><Input id="k-code" name="code" defaultValue={c?.code} className="font-mono uppercase" /></Field>
          <Field label="Tên" htmlFor="k-title"><Input id="k-title" name="title" defaultValue={c?.title} placeholder="Giá phòng 2027" /></Field>
          <Field label="Hiệu lực từ *" htmlFor="k-from" error={e.validFrom}><Input id="k-from" name="validFrom" type="date" defaultValue={c?.validFrom} /></Field>
          <Field label="Đến *" htmlFor="k-to" error={e.validTo}><Input id="k-to" name="validTo" type="date" defaultValue={c?.validTo} /></Field>
          <Field label="Tiền tệ" htmlFor="k-cur"><NativeSelect id="k-cur" name="currency" defaultValue={c?.currency ?? "VND"}><option>VND</option><option>USD</option></NativeSelect></Field>
          <Field label="Link file (Drive)" htmlFor="k-url" error={e.fileUrl}><Input id="k-url" name="fileUrl" type="url" defaultValue={c?.fileUrl} /></Field>
          <Field label="Chính sách huỷ" htmlFor="k-cancel" className="sm:col-span-2"><Textarea id="k-cancel" name="cancellationPolicy" rows={2} defaultValue={c?.cancellationPolicy} /></Field>
          <Field label="Chính sách trẻ em" htmlFor="k-child" className="sm:col-span-2"><Textarea id="k-child" name="childPolicy" rows={2} defaultValue={c?.childPolicy} /></Field>
          <Field label="Ghi chú" htmlFor="k-note" className="sm:col-span-2"><Input id="k-note" name="note" defaultValue={c?.note} /></Field>
          {c && <div className="flex items-center gap-2 sm:col-span-2"><Checkbox id="k-active" name="active" defaultChecked={c.active} /><Label htmlFor="k-active">Còn áp dụng</Label></div>}
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteContractButton({ supplierId, c }: { supplierId: string; c: SupplierContract }) {
  const router = useRouter();
  return (
    <Button variant="ghost" size="icon" aria-label={`Xoá hợp đồng ${c.code}`} onClick={async () => { if (await confirmDialog(`Xoá hợp đồng ${c.code}?`, "Xoá")) { await deleteContract(supplierId, c.id); router.refresh(); } }}>
      <Trash2 />
    </Button>
  );
}

// ---------------- Gộp tên NCC gõ tay ----------------

export interface FreeTextRow { name: string; services: number; bookings: number; amount: number; suggestId?: string; suggestName?: string }

export function FreeTextLinker({ rows, suppliers }: { rows: FreeTextRow[]; suppliers: { id: string; label: string }[] }) {
  const router = useRouter();
  const [pending, start] = useRun();
  const [pick, setPick] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.name, r.suggestId ?? ""])));
  const run = (r: FreeTextRow) =>
    start(async () => {
      const id = pick[r.name] || null;
      const res = await linkFreeTextSupplier(r.name, id === "__new" ? null : id);
      if (res.error) toast.error(res.error);
      else { toast.success(`Đã gắn ${res.count} dịch vụ`); router.refresh(); }
    });
  return (
    <div className="divide-y">
      {rows.map((r) => (
        <div key={r.name} className="flex flex-wrap items-center gap-2 py-2">
          <div className="min-w-0 flex-1 basis-52">
            <div className="font-medium">“{r.name}”</div>
            <div className="text-xs text-muted-foreground">{r.services} dịch vụ · {r.bookings} booking · {money(r.amount)}</div>
          </div>
          <label className="sr-only" htmlFor={`ft-${r.name}`}>Gắn “{r.name}” vào</label>
          <NativeSelect id={`ft-${r.name}`} className="w-64" value={pick[r.name] ?? ""} onChange={(e) => setPick({ ...pick, [r.name]: e.target.value })}>
            <option value="">— Chọn NCC —</option>
            <option value="__new">+ Tạo NCC nháp tên này</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </NativeSelect>
          <Button size="sm" variant="outline" disabled={pending || !pick[r.name]} onClick={() => run(r)}><Link2 /> Gắn</Button>
        </div>
      ))}
    </div>
  );
}
