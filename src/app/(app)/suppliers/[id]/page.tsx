import { asksCabinUnit, cabinUnitNo } from "@/lib/domain/cabin-price";
import Link from "next/link";
import { policyLabel } from "@/lib/domain/cancel-policy";
import { notFound } from "next/navigation";
import { Download, Pencil } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UrlTabs } from "@/components/url-tabs";
import { citiesData } from "@/lib/data/cities";
import { auditFor, dbWithCatalog } from "@/lib/data/repo";
import { supplierExtras } from "@/lib/data/suppliers";
import { transportData } from "@/lib/data/transport";
import { SupplierTariffsPanel } from "../../catalog/transport/tariff-panel";
import { PRODUCT_CATEGORY_LABEL, REGION_LABEL, UNIT_LABEL, isAutoPriced, supplierPriceFor } from "@/lib/domain/catalog";
import { todayISO, fmtDateTime } from "@/lib/domain/dates";
import { monthEnd } from "@/lib/domain/finance/reports";
import { SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { isLive } from "@/lib/domain/finance/txn";
import { parseMonth } from "@/lib/domain/period";
import { outstandingBySupplier, statementPeriod, supplierOverpaid, supplierStatement } from "@/lib/domain/supplier-ledger";
import { chipCls, LINE_BOX, ListBox, Metric, MetricRow, Section } from "@/components/lean";
import { MonthPicker } from "@/components/month-picker";
import { fundOptionsOf, prepaidFunds } from "@/lib/data/funds";
import { SupplierRefundList } from "../../_trip/supplier-refunds";
import {
  CONTACT_ROLE_LABEL, SUPPLIER_STATUS_LABEL, SUPPLIER_TYPE_LABEL, agingBuckets, contractState, maskAccount, missingInfo, paymentTermsLabel, supplierStatus, supplierTypes,
  type ContactRole, type SupplierStatus,
} from "@/lib/domain/suppliers";
import { defaultPriceYear, otherPrices, yearPrice, yearWindow } from "@/lib/domain/price-edit";
import { tariffHref } from "@/lib/domain/transport";
import { money, moneyCur, moneyShort } from "@/lib/format";
import { showNum } from "@/lib/num-text";
import { cn } from "@/lib/utils";
import {
  can, canChangeSupplierCode, canEditOps, canManageFinance, canEditSupplierRates, canEditSuppliers, canManageSupplierBank, canManageSupplierStatus, canSeeBooking, canSeeSupplierBank, canVerifySupplierBank, canViewCatalog, canViewSuppliers, canViewTransport,
} from "@/lib/rbac";
import { optionLabelOf, priceGrid, serviceBaseName } from "@/lib/domain/catalog-grid";
import { OptionsGrid } from "../../catalog/[id]/options-grid";
import { currentUser, requireUser } from "@/lib/session";
import { pickTab } from "@/lib/tabs";
import { bookingUrl } from "@/lib/trip-nav";
import { YearPills, YearPriceCell } from "@/components/year-price";
import { LinkActions, LinkSupplierDialog, type ProductOption } from "@/components/supplier-rates";
import {
  BankActions, BankDialog, PrepaidDialog, ContactDialog, ContactRow, ContractDialog, DeleteContractButton, StatusBadge, StatusMenu, SupplierDialog, type BankView,
} from "../supplier-client";

export const dynamic = "force-dynamic";

const TABS = ["info", "services", "transport", "contracts", "payables", "log"] as const;
const dmy = (d?: string) => (d ? d.split("-").reverse().join("/") : "—");
const CONTRACT_TONE = { FUTURE: "blue", ACTIVE: "green", EXPIRING: "amber", EXPIRED: "red", INACTIVE: "gray" } as const;
const CONTRACT_LABEL = { FUTURE: "Chưa hiệu lực", ACTIVE: "Đang hiệu lực", EXPIRING: "Sắp hết hạn", EXPIRED: "Hết hạn", INACTIVE: "Ngưng" } as const;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const s = user && canViewSuppliers(user) ? (await dbWithCatalog()).suppliers.find((x) => x.id === id) : undefined;
  return { title: s ? s.name : "Nhà cung cấp" };
}

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; tariff?: string; year?: string; m?: string; half?: string }> }) {
  const user = await requireUser();
  if (!canViewSuppliers(user)) notFound();
  const { id } = await params;
  const [d, ex, cities] = await Promise.all([dbWithCatalog(), supplierExtras(), citiesData()]);
  const s = d.suppliers.find((x) => x.id === id);
  if (!s) notFound();
  const sp = await searchParams;
  // Biểu giá xe (docs/TRANSPORT.md): nhà xe (loại Xe) hoặc NCC đã có biểu giá
  const showTransport = canViewTransport(user) && (supplierTypes(s).includes("TRANSPORT") || (await transportData()).tariffs.some((t) => t.supplierId === s.id));
  const seeDebt = canEditOps(user) || can(user, "finance.view_all");
  const picked = pickTab(sp.tab, TABS);
  const tab = (picked === "transport" && !showTransport) || (picked === "payables" && !seeDebt) ? "info" : picked;
  const today = todayISO();
  const edit = canEditSuppliers(user);
  const canStatus = canManageSupplierStatus(user);
  const seeBank = canSeeSupplierBank(user);
  const manageBank = canManageSupplierBank(user);
  const status = supplierStatus(s);
  const types = supplierTypes(s);
  const city = s.cityId ? cities.find((c) => c.id === s.cityId) : undefined;
  const contacts = ex.contactsOf.get(s.id) ?? [];
  const banks = ex.banksOf.get(s.id) ?? [];
  const contracts = ex.contractsOf.get(s.id) ?? [];
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const missing = status === "DRAFT" || status === "ACTIVE" ? missingInfo(s, contacts) : [];

  // Dịch vụ & giá (D22 GĐ2): dịch vụ riêng của NCC (giá chuẩn) + dịch vụ chung NCC được gắn (giá riêng của NCC)
  const rates = canEditSupplierRates(user);
  const links = d.supplierProducts.filter((l) => l.supplierId === s.id && l.active);
  const linkOf = new Map(links.map((l) => [l.productId, l]));
  const products = d.products
    .filter((p) => p.supplierId === s.id || linkOf.has(p.id))
    .sort((a, b) => Number(b.active) - Number(a.active) || (a.serviceCode ?? "").localeCompare(b.serviceCode ?? "") || a.name.localeCompare(b.name));
  // Khách sạn / tàu: mỗi hạng phòng / cabin là một dịch vụ — lưới giá theo khung mùa của năm. Cả trang dùng chung một năm (`?year=`)
  const isRoom = (p: (typeof products)[number]) => p.supplierId === s.id && (p.category === "HOTEL" || p.category === "CRUISE");
  const roomYears = priceGrid(products.filter(isRoom).map((p) => p.id), d.productPrices).years;
  const thisYear = Number(today.slice(0, 4)), nextUp = defaultPriceYear(today), req = Number(sp.year);
  const year = Number.isInteger(req) && req >= 2000 && req <= 2100 ? req : roomYears.length && !roomYears.includes(nextUp) ? (roomYears.includes(thisYear) ? thisYear : roomYears.filter((y) => y <= thisYear).at(-1) ?? roomYears[0]) : nextUp;
  const pillYears = [...new Set([...roomYears, thisYear, thisYear + 1])].sort();
  const roomGrids = (["HOTEL", "CRUISE"] as const).filter((c) => types.includes(c) || products.some((p) => p.category === c)).map((category) => {
    const rooms = products.filter((p) => p.category === category && p.supplierId === s.id).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "vi"));
    const g = priceGrid(rooms.map((r) => r.id), d.productPrices, year);
    return {
      category, noun: category === "HOTEL" ? "hạng phòng" : "loại cabin", slots: g.slots,
      options: rooms.map((o) => ({ id: o.id, label: optionLabelOf(o, serviceBaseName(o.name, o.optionLabel)) || o.name, active: o.active, ...(asksCabinUnit(o) ? { per: cabinUnitNo(o) } : {}) })),
      cells: Object.fromEntries([...g.cells].map(([pid, m]) => [pid, Object.fromEntries([...m].map(([k, x]) => [k, x.cost]))])),
      dups: Object.fromEntries([...g.dups].map(([pid, m]) => [pid, Object.fromEntries(m)])),
    };
  });
  // Dịch vụ xe tính từ biểu giá: xem / sửa ở tab Biểu giá xe, không lặp lại ở đây (sửa tay sẽ mất ở lần tính sau)
  const autoCount = products.filter((p) => p.active && isAutoPriced(p)).length;
  const rateYear = Math.max(year, thisYear);
  const priceRows = products.filter((p) => !isRoom(p) && !isAutoPriced(p)).map((p) => {
    const own = p.supplierId === s.id, sid = own ? undefined : s.id, ps = d.productPrices.filter((x) => x.productId === p.id);
    const cur = yearPrice(ps, rateYear, today, sid), others = otherPrices(ps, rateYear, today, cur, sid);
    const old = cur ? undefined : supplierPriceFor(ps, p, s.id, yearWindow(rateYear, today)[0], undefined, d.settings.oldPricePct);
    return { p, own, link: linkOf.get(p.id), cur, old, others, std: own ? undefined : yearPrice(ps, rateYear, today) };
  });
  const linkable: ProductOption[] = rates
    ? d.products.filter((p) => p.active && !p.supplierId && !linkOf.has(p.id)).map((p) => ({ id: p.id, code: p.code, name: p.optionLabel && !p.name.includes(p.optionLabel) ? `${p.name} — ${p.optionLabel}` : p.name, category: PRODUCT_CATEGORY_LABEL[p.category] }))
    : [];

  // Booking dùng NCC này (chỉ booking người xem được thấy)
  const visible = new Map(d.bookings.filter((b) => canSeeBooking(user, b)).map((b) => [b.id, b]));
  const services = d.services.filter((x) => x.supplierId === s.id && visible.has(x.bookingId)).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  // Công nợ
  const owed = outstandingBySupplier(services, d.supplierPayments, [...visible.values()], () => s).find((g) => g.supplierId === s.id);
  const items = owed?.items ?? [];
  const aging = agingBuckets(items, today);
  const prepaid = seeDebt ? prepaidFunds(d).get(s.id) : undefined;
  const prepaidMoves = prepaid ? d.finTxns.filter((t) => isLive(t) && (t.accountId === prepaid.id || t.toAccountId === prepaid.id)).sort((a, c) => c.date.localeCompare(a.date)).slice(0, 20) : [];
  const over = seeDebt ? supplierOverpaid(services, d.supplierPayments, [...visible.values()]) : [];
  // Đối chiếu theo kỳ: mặc định tháng này
  const month = parseMonth(sp.m, today.slice(0, 7)), period = statementPeriod(month, sp.half);
  const stmt = supplierStatement(services, d.supplierPayments, [...visible.values()], period.from, period.to, () => s);

  const history = (await auditFor([s.id])).reverse().slice(0, 50);
  const cityOpts = cities.filter((c) => c.active || c.id === s.cityId).map((c) => ({ id: c.id, label: `${c.nameEn} (${c.code})` }));
  const bankViews: BankView[] = banks.map((b) => ({ id: b.id, bankName: b.bankName, accountNo: b.accountNo, accountName: b.accountName, branch: b.branch, currency: b.currency, isDefault: b.isDefault, note: b.note, verified: b.verifiedAt, canVerify: canVerifySupplierBank(user, b) }));

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/suppliers", label: "Nhà cung cấp" }]}
        title={s.name}
        actions={
          <>
            {canStatus && <StatusMenu id={s.id} status={status} />}
            {edit && <SupplierDialog s={s} cities={cityOpts} canStatus={canStatus} canCode={canChangeSupplierCode(user)} trigger={<Button size="sm" variant="outline"><Pencil /> Sửa</Button>} />}
          </>
        }
      />
      <PageBody>
        <div className={cn(LINE_BOX, "flex flex-wrap items-center gap-2 text-sm")}>
          <span className="font-mono text-muted-foreground">{s.code}</span>
          <StatusBadge s={status} />
          {types.map((t) => <ToneBadge key={t} t="gray">{SUPPLIER_TYPE_LABEL[t]}</ToneBadge>)}
          {city && <span className="text-muted-foreground">· {city.nameEn}</span>}
          {s.star ? <ToneBadge t="gray">{s.star} sao</ToneBadge> : null}
          {s.rating ? <span className="text-amber-700" aria-label={`Đánh giá ${s.rating}/5`}>{"★".repeat(s.rating)}<span className="text-muted-foreground/40">{"★".repeat(5 - s.rating)}</span></span> : null}
        </div>
        {missing.length > 0 && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">Còn thiếu: {missing.join(", ")}</p>}
        {status === "BLOCKED" && <p className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">NCC đang bị chặn — không chọn được ở phiếu điều tour.</p>}

        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
          {seeDebt && <><StatCard label="Còn phải trả" value={moneyShort(owed?.total ?? 0)} hint={<>{items.length} khoản{prepaid && prepaid.balance > 0.5 && <> · trả trước còn {moneyShort(prepaid.balance)}</>}{over.length > 0 && <> · phải hoàn {moneyShort(over.reduce((t, x) => t + x.over, 0))}</>}</>} />
          <StatCard label="Quá hạn" value={moneyShort(aging.d1_30 + aging.d31_60 + aging.d60)} tone={aging.d1_30 + aging.d31_60 + aging.d60 ? "bad" : "good"} /></>}
          <StatCard label="Booking" value={new Set(services.map((x) => x.bookingId)).size} hint={`${services.length} dịch vụ`} />
          <StatCard label="Dịch vụ trong danh mục" value={products.filter((p) => p.active).length} />
        </div>

        <UrlTabs value={tab} first={TABS[0]}>
          <TabsList className="max-w-full overflow-x-auto">
            <TabsTrigger value="info">Thông tin</TabsTrigger>
            <TabsTrigger value="services">Dịch vụ & giá ({products.length - products.filter(isAutoPriced).length})</TabsTrigger>
            {showTransport && <TabsTrigger value="transport">Biểu giá xe</TabsTrigger>}
            <TabsTrigger value="contracts">Hợp đồng ({contracts.length})</TabsTrigger>
            {seeDebt && <TabsTrigger value="payables">Công nợ</TabsTrigger>}
            <TabsTrigger value="log">Nhật ký</TabsTrigger>
          </TabsList>

          {showTransport && (
            <TabsContent value="transport">
              <SupplierTariffsPanel user={user} supplierId={s.id} tariffId={sp.tariff} />
            </TabsContent>
          )}
          <TabsContent value="info" className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader><CardTitle className="text-base">Pháp lý & thanh toán</CardTitle></CardHeader>
              <CardContent>
                <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Tên pháp lý</dt><dd>{s.legalName || "—"}</dd>
                  <dt className="text-muted-foreground">Mã số thuế</dt><dd>{s.taxCode || "—"}</dd>
                  <dt className="text-muted-foreground">Địa chỉ</dt><dd>{s.address || "—"}</dd>
                  <dt className="text-muted-foreground">Website</dt><dd className="truncate">{s.website ? <a href={s.website.startsWith("http") ? s.website : `https://${s.website}`} target="_blank" rel="noreferrer" className="text-primary hover:underline">{s.website}</a> : "—"}</dd>
                  <dt className="text-muted-foreground">Tiền tệ</dt><dd>{s.currency ?? "VND"}</dd>
                  <dt className="text-muted-foreground">Thanh toán</dt><dd>{paymentTermsLabel(s) ?? "—"}</dd>
                  <dt className="text-muted-foreground">Chính sách huỷ</dt><dd>{policyLabel(s.cancelPolicy) ?? "—"}</dd>
                  {s.note && <><dt className="text-muted-foreground">Ghi chú</dt><dd className="whitespace-pre-line">{s.note}</dd></>}
                </dl>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-base">Người liên hệ<InfoTip>Người ở vai trò “Đặt dịch vụ” (ưu tiên người chính) được dùng khi gửi yêu cầu đặt dịch vụ cho NCC.</InfoTip></CardTitle>
                {edit && <ContactDialog supplierId={s.id} />}
              </CardHeader>
              <CardContent className="divide-y">
                {contacts.map((c) => <ContactRow key={c.id} supplierId={s.id} c={c} canEdit={edit} />)}
                {contacts.length === 0 && <p className="text-sm text-muted-foreground">Chưa có người liên hệ</p>}
              </CardContent>
            </Card>
            {seeBank && (
              <Card className="lg:col-span-2">
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle className="text-base">Tài khoản ngân hàng<InfoTip>Chỉ Kế toán / Quản lý thêm, sửa và xác minh. Đổi số tài khoản thì phải xác minh lại: gọi NCC qua số đã có trong hồ sơ. Người vừa nhập không tự xác minh, trừ Quản lý; mỗi lần thêm, đổi đều báo Kế toán và Quản lý.</InfoTip></CardTitle>
                  {manageBank && <BankDialog supplierId={s.id} />}
                </CardHeader>
                <CardContent className="divide-y">
                  {bankViews.map((b) => (
                    <div key={b.id} className="flex flex-wrap items-center gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">{b.bankName} · <span className="font-mono">{manageBank ? b.accountNo : maskAccount(b.accountNo)}</span> {b.isDefault && <ToneBadge t="blue">Mặc định</ToneBadge>}</div>
                        <div className="text-xs text-muted-foreground">{[b.accountName, b.branch, b.currency].filter(Boolean).join(" · ")}</div>
                      </div>
                      {b.verified ? <ToneBadge t="green">Đã xác minh {fmtDateTime(b.verified).split(" ")[0]}</ToneBadge> : <ToneBadge t="amber">Chưa xác minh</ToneBadge>}
                      {manageBank && <BankActions supplierId={s.id} b={b} />}
                    </div>
                  ))}
                  {banks.length === 0 && <p className="text-sm text-muted-foreground">{s.bankInfo ? <>Ghi chú cũ: {s.bankInfo}</> : "Chưa có tài khoản"}</p>}
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="services" className="space-y-3">
            {roomGrids.map((g) => (
              <Card key={g.category} className="gap-3 pt-4 pb-0">
                <CardHeader><CardTitle>{g.category === "HOTEL" ? "Hạng phòng" : "Loại cabin"} và giá ({g.options.filter((o) => o.active).length})<InfoTip>Mỗi dòng là một dịch vụ. Gõ giá vào ô rồi Enter; xoá trắng ô = bỏ giá. Dán được cả khối từ Excel. Cột là khung giá: mùa, khoảng ngày, ngày thường / cuối tuần.</InfoTip></CardTitle></CardHeader>
                <CardContent className="px-0"><OptionsGrid supplierId={s.id} category={g.category} noun={g.noun} options={g.options} slots={g.slots} cells={g.cells} dups={g.dups} years={pillYears} year={year} canEdit={rates} allowUsd /></CardContent>
              </Card>
            ))}
            {autoCount > 0 && <p className={cn(LINE_BOX, "text-sm text-muted-foreground")}>{autoCount} dịch vụ xe theo tuyến tính từ biểu giá. {showTransport && <Link href={tariffHref(s.id)} className="font-medium text-primary hover:underline">Mở biểu giá xe</Link>}</p>}
            {(priceRows.length > 0 || (roomGrids.length === 0 && !autoCount)) && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <YearPills years={[thisYear, thisYear + 1]} year={rateYear} query="tab=services" />
              {rates && <LinkSupplierDialog supplierId={s.id} products={linkable} />}
            </div>
            <Card className="py-0">
              <CardContent className="overflow-x-auto p-0">
                <Table className="min-w-[46rem]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Dịch vụ</TableHead>
                      <TableHead>Đơn vị</TableHead>
                      <TableHead className="text-right">Giá NCC {rateYear}<InfoTip>Giá Thường, mọi ngày, mọi số khách. Năm này chưa có giá thì gõ vào ô là tạo dòng giá mới; số mờ là giá cũ báo giá đang tạm lấy. Giá theo mùa, theo số khách sửa ở trang dịch vụ.</InfoTip></TableHead>
                      <TableHead>Kỳ giá</TableHead>
                      <TableHead className="text-right">Giá chuẩn {rateYear}</TableHead>
                      {rates && <TableHead className="w-20 pr-4" />}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {priceRows.map(({ p, own, link, cur, old, others, std }) => {
                      const extra = p.optionLabel && !p.name.includes(p.optionLabel) ? p.optionLabel : p.vehicle;
                      const label = [p.name, extra].filter(Boolean).join(" · "), currency = (cur ?? old)?.currency ?? "VND";
                      return (
                        <TableRow key={p.id} className={p.active ? "" : "opacity-50"}>
                          <TableCell className="pl-4">
                            {canViewCatalog(user) ? <Link href={`/catalog/${p.id}`} className="font-medium hover:underline">{p.name}</Link> : <span className="font-medium">{p.name}</span>}
                            {extra && <span className="text-muted-foreground"> · {extra}</span>}
                            <div className="text-xs text-muted-foreground">
                              {PRODUCT_CATEGORY_LABEL[p.category]}{p.region && <> · {REGION_LABEL[p.region]}</>} · {own ? "dịch vụ riêng" : "dịch vụ chung"}
                              {link?.preferred && <> · <span className="text-amber-700">★ ưu tiên</span></>}
                              {link?.supplierRef && <> · mã NCC: {link.supplierRef}</>}
                            </div>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">{UNIT_LABEL[p.unit]}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {rates
                              ? <YearPriceCell key={`${rateYear}:${cur?.id}:${cur?.cost}`} supplierId={s.id} productId={p.id} year={rateYear} cost={cur?.cost} old={old?.cost} currency={currency} label={label} />
                              : cur ? moneyCur(cur.cost, cur.currency) : <span className="text-muted-foreground">{old ? moneyCur(old.cost, old.currency) : "—"}</span>}
                            {others.length > 0 && <div className="text-xs text-muted-foreground">{others.slice(0, 2).map((x) => `${x.label}: ${showNum(x.cost, x.currency ?? "VND")}`).join(" · ")}{others.length > 2 && ` · còn ${others.length - 2} mức`}</div>}
                          </TableCell>
                          <TableCell className={cn("text-xs", cur ? "text-muted-foreground" : "text-amber-700 dark:text-amber-300")}>{cur ? `${dmy(cur.validFrom)} – ${dmy(cur.validTo)}` : old?.oldYear ? `Chưa có giá ${rateYear}, đang lấy giá ${old.oldYear}` : `Chưa có giá ${rateYear}`}</TableCell>
                          <TableCell className="text-right text-sm text-muted-foreground tabular-nums">{own ? "—" : std ? money(std.cost) : "—"}</TableCell>
                          {rates && <TableCell className="pr-4 text-right">{link && <LinkActions linkId={link.id} preferred={link.preferred} label={label} />}</TableCell>}
                        </TableRow>
                      );
                    })}
                    {priceRows.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Chưa có dịch vụ nào gắn NCC này</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            </>}
          </TabsContent>

          <TabsContent value="contracts" className="space-y-3">
            {canStatus && <div className="flex justify-end"><ContractDialog supplierId={s.id} /></div>}
            <Card className="py-0">
              <CardContent className="divide-y px-4">
                {contracts.map((c) => {
                  const st = contractState(c, today);
                  return (
                    <div key={c.id} className="flex flex-wrap items-start gap-2 py-3">
                      <div className="min-w-0 flex-1 basis-60">
                        <div className="font-medium"><span className="font-mono">{c.code}</span>{c.title && <> · {c.title}</>} <ToneBadge t={CONTRACT_TONE[st]}>{CONTRACT_LABEL[st]}</ToneBadge></div>
                        <div className="text-sm text-muted-foreground">{dmy(c.validFrom)} – {dmy(c.validTo)} · {c.currency}{c.fileUrl && <> · <a href={c.fileUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">File hợp đồng</a></>}</div>
                        {c.cancellationPolicy && <div className="mt-1 text-sm"><span className="text-muted-foreground">Huỷ: </span>{c.cancellationPolicy}</div>}
                        {c.childPolicy && <div className="text-sm"><span className="text-muted-foreground">Trẻ em: </span>{c.childPolicy}</div>}
                        {c.note && <div className="text-sm text-muted-foreground">{c.note}</div>}
                      </div>
                      {canStatus && <div className="flex gap-1"><ContractDialog supplierId={s.id} c={c} /><DeleteContractButton supplierId={s.id} c={c} /></div>}
                    </div>
                  );
                })}
                {contracts.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Chưa có hợp đồng</p>}
              </CardContent>
            </Card>
          </TabsContent>

          {seeDebt && <TabsContent value="payables" className="space-y-6">
            {(prepaid || canManageFinance(user)) && fundOptionsOf(d) && (
              <Section title="Trả trước" count={`còn ${money(prepaid?.balance ?? 0)}đ`} info="Tiền công ty đang để ở NCC: đặt trước, hoặc NCC giữ lại sau khi huỷ dịch vụ. Khi trả NCC này, chọn quỹ Trả trước để trừ dần."
                action={canManageFinance(user) && <PrepaidDialog supplierId={s.id} name={s.name} balance={prepaid?.balance ?? 0} funds={fundOptionsOf(d)} methods={d.settings.paymentMethods} today={today} />}>
                {prepaidMoves.length > 0 && (
                  <ListBox>
                    {prepaidMoves.map((t) => {
                      const into = t.toAccountId === prepaid!.id || t.kind === "SUPPLIER_REFUND", sv = t.opsServiceId ? services.find((x) => x.id === t.opsServiceId) : undefined;
                      return (
                        <div key={t.id} className="flex justify-between gap-3 border-t px-4 py-2 text-sm first:border-t-0">
                          <span className="min-w-0">{dmy(t.date)} · {t.kind === "TRANSFER" ? (into ? "Nạp trả trước" : "NCC trả lại") : t.kind === "SUPPLIER_REFUND" ? "Giữ lại từ" : "Trừ vào"} {sv && `${visible.get(sv.bookingId)?.code ?? ""} · ${sv.description}`}{t.note && <span className="text-muted-foreground"> · {t.note}</span>}</span>
                          <span className={into ? "text-emerald-700 tabular-nums" : "tabular-nums"}>{into ? "+" : "−"}{money(t.amount)}</span>
                        </div>
                      );
                    })}
                  </ListBox>
                )}
              </Section>
            )}
            <SupplierRefundList d={d} user={user} rows={over} funds={fundOptionsOf(d)} today={today} showBooking />
            <Section className={cn(LINE_BOX, "[&>div]:mb-0")} title="Còn phải trả" count={<>{money(owed?.total ?? 0)}đ · {items.length} khoản{items[0]?.dueDate && ` · hạn sớm nhất ${dmy(items[0].dueDate)}`}</>} info="Hạn theo điều khoản thanh toán của NCC; hạn cọc nhập ở dịch vụ được ưu tiên tới khi đã trả đủ cọc. Xem từng khoản ở Trả nhà cung cấp."
              action={items.length > 0 && <Button asChild size="sm" variant="outline"><Link href={`/operations/payables?open=${s.id}${canManageFinance(user) ? "" : "&all=1"}`}>{canManageFinance(user) ? "Trả NCC" : "Đề nghị thanh toán"}</Link></Button>} />
            <Section title="Đối chiếu" info="Phát sinh theo ngày dùng dịch vụ (không gồm dịch vụ huỷ, NCC từ chối); đã trả gồm cọc, tiền guide trả hộ và trừ vào trả trước, trừ tiền NCC hoàn. Nợ âm: NCC đang giữ tiền của công ty."
              action={
                <>
                  <MonthPicker value={month} current={today.slice(0, 7)} />
                  <nav aria-label="Kỳ" className="flex gap-1.5">
                    {([["", "Cả tháng"], ["1", "1–15"], ["2", `16–${period.half === "1" ? monthEnd(month).slice(8) : period.to.slice(8)}`]] as const).map(([k, label]) => <Link key={k} scroll={false} href={`/suppliers/${s.id}?tab=payables&m=${month}${k ? `&half=${k}` : ""}`} aria-current={period.half === k ? "page" : undefined} className={chipCls(period.half === k)}>{label}</Link>)}
                  </nav>
                  <Button asChild size="sm" variant="outline"><a href={`/api/suppliers/${s.id}/statement?m=${month}&half=${period.half}`}><Download /> Excel</a></Button>
                </>
              }>
              <MetricRow className="mb-3">
                <Metric label="Nợ đầu kỳ" value={money(stmt.opening)} />
                <Metric label="Phát sinh" value={money(stmt.incurred)} />
                <Metric label="Đã trả" value={money(stmt.paid)} />
                <Metric label="Nợ cuối kỳ" value={money(stmt.closing)} tone={stmt.closing < -0.5 ? "good" : undefined} />
              </MetricRow>
              <ListBox className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Ngày</TableHead>
                      <TableHead>Booking · dịch vụ</TableHead>
                      <TableHead className="hidden sm:table-cell">Mã đặt</TableHead>
                      <TableHead className="text-right">Thành tiền</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">Đã trả</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">Còn nợ</TableHead>
                      <TableHead className="hidden pr-4 sm:table-cell">Hoá đơn</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stmt.lines.map((l) => (
                      <TableRow key={l.service.id}>
                        <TableCell className="pl-4 whitespace-nowrap">{dmy(l.service.date ?? l.booking.endDate).slice(0, 5)}</TableCell>
                        <TableCell className="whitespace-normal"><Link href={bookingUrl(l.booking, "ops")} className="font-mono text-xs hover:underline">{l.booking.bookingNo}</Link> <span className="text-xs text-muted-foreground">{l.booking.customerName} · {l.booking.adults + l.booking.children} khách</span><div>{l.service.description}{l.service.status !== "BOOKED" && <span className="text-xs text-amber-700"> · {SERVICE_STATUS_LABEL[l.service.status]}</span>}</div></TableCell>
                        <TableCell className="hidden font-mono text-xs sm:table-cell">{l.service.bookingRef}</TableCell>
                        <TableCell className="pr-4 text-right tabular-nums sm:pr-2">{money(l.amount)}</TableCell>
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">{money(l.paid)}</TableCell>
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">{l.amount - l.paid > 0.5 ? money(l.amount - l.paid) : "—"}</TableCell>
                        <TableCell className="hidden pr-4 text-xs sm:table-cell">{l.service.invoiceReceivedAt ? l.service.invoiceNo || "đã nhận" : <span className="text-muted-foreground">chưa</span>}</TableCell>
                      </TableRow>
                    ))}
                    {stmt.lines.length === 0 && <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Không có dịch vụ trong kỳ</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </ListBox>
              {stmt.payments.length > 0 && (
                <>
                  <h4 className="mt-4 mb-2 text-sm font-semibold">Đã trả trong kỳ</h4>
                  <ListBox>
                    {stmt.payments.map(({ payment: p, service, booking }) => (
                      <div key={p.id} className="flex justify-between gap-3 border-t px-4 py-2 text-sm first:border-t-0">
                        <span className="min-w-0">{dmy(p.date)} · <span className="font-mono text-xs">{booking.bookingNo}</span> {service.description}{p.method && <span className="text-muted-foreground"> · {p.method}</span>}</span>
                        <span className={cn("tabular-nums", p.amount < 0 && "text-emerald-700")}>{p.amount < 0 ? "−" : ""}{money(Math.abs(p.amount))}</span>
                      </div>
                    ))}
                  </ListBox>
                </>
              )}
            </Section>
          </TabsContent>}

          <TabsContent value="log">
            <Card>
              <CardContent>
                <ul className="space-y-3 text-sm">
                  {history.map((h) => {
                    const dt = (h.detail ?? {}) as Record<string, unknown>;
                    const pair = (k: string) => (Array.isArray(dt[k]) ? (dt[k] as string[]) : undefined);
                    const st = pair("status");
                    const label =
                      h.action === "create" ? <>Tạo NCC{dt.quick ? " (tạo nhanh từ phiếu điều tour)" : dt.fromFreeText ? " (từ tên gõ tay)" : ""}</>
                      : h.action === "status" && st ? <>Đổi trạng thái: {SUPPLIER_STATUS_LABEL[st[0] as SupplierStatus] ?? st[0]} → <b>{SUPPLIER_STATUS_LABEL[st[1] as SupplierStatus] ?? st[1]}</b></>
                      : h.action === "update" ? <>Sửa thông tin{pair("code") && <> · mã {pair("code")![0]} → <b>{pair("code")![1]}</b></>}{st && <> · trạng thái → <b>{SUPPLIER_STATUS_LABEL[st[1] as SupplierStatus]}</b></>}</>
                      : h.action === "contact_create" ? <>Thêm liên hệ {String(dt.name)} ({CONTACT_ROLE_LABEL[dt.role as ContactRole] ?? ""})</>
                      : h.action === "contact_update" ? <>Sửa liên hệ {String(dt.name)}</>
                      : h.action === "contact_delete" ? <>Xoá một liên hệ</>
                      : h.action === "bank_create" ? <>Thêm tài khoản {String(dt.bankName)} {maskAccount(String(dt.accountNo ?? ""))}</>
                      : h.action === "bank_update" ? <>Sửa tài khoản{dt.unverified ? <> — <b className="text-amber-700 dark:text-amber-300">đổi số / ngân hàng, cần xác minh lại</b></> : ""}</>
                      : h.action === "bank_verify" ? <>Xác minh tài khoản ngân hàng</>
                      : h.action === "bank_delete" ? <>Xoá tài khoản {String(dt.bankName)} {maskAccount(String(dt.accountNo ?? ""))}</>
                      : h.action === "contract_create" ? <>Thêm hợp đồng {String(dt.code)} ({dmy(String(dt.validFrom))} – {dmy(String(dt.validTo))})</>
                      : h.action === "contract_update" ? <>Sửa hợp đồng {String(dt.code)}</>
                      : h.action === "contract_delete" ? <>Xoá một hợp đồng</>
                      : h.action === "link_free_text" ? <>Gắn tên gõ tay “{String(dt.name)}” ({(dt.services as unknown[] | undefined)?.length ?? 0} dịch vụ)</>
                      : <>{h.action}</>;
                    return (
                      <li key={h.id}>
                        <div>{label}</div>
                        <div className="text-xs text-muted-foreground">{fmtDateTime(h.createdAt)} · {users.get(h.userId ?? "") ?? "Hệ thống"}</div>
                      </li>
                    );
                  })}
                  {history.length === 0 && <li className="text-muted-foreground">Chưa có thay đổi</li>}
                </ul>
              </CardContent>
            </Card>
          </TabsContent>
        </UrlTabs>
      </PageBody>
    </>
  );
}
