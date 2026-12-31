import { LINE_BOX } from "@/components/lean";
import { asksCabinUnit, cabinUnit, cabinUnitNo } from "@/lib/domain/cabin-price";
import { catalogData } from "@/lib/data/repo";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { AlertTriangle, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LinkActions, LinkSupplierDialog } from "@/components/supplier-rates";
import type { SupplierOption } from "@/components/supplier-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { tariffHref } from "@/lib/domain/transport";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { auditFor, dbWithCatalog } from "@/lib/data/repo";
import { isAutoPriced,
  DAY_TYPE_LABEL, PRODUCT_CATEGORY_LABEL, REGION_LABEL, SEASON_LABEL, UNIT_LABEL, overlappingPrices, PAX_TYPE_LABEL, priceFor, standardPrices, uncoveredRanges, type DayType, type ProductPrice, type Season,
} from "@/lib/domain/catalog";
import { addDays, fmtDate, todayISO, fmtDateTime } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { showNum } from "@/lib/num-text";
import { canEditServiceOptions, canEditSupplierRates, canManageCatalog, canViewCatalog } from "@/lib/rbac";
import { catalogTabOf, optionLabelOf, serviceBaseName } from "@/lib/domain/catalog-grid";
import { serviceName } from "@/lib/domain/quote-auto";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { selectableSupplier, supplierStatus, supplierTypes } from "@/lib/domain/suppliers";
import { citiesData } from "@/lib/data/cities";
import { CopyPricesButton, DeletePriceButton, PriceDialog, ProductDialog } from "../catalog-client";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(), { id } = await params;
  return { title: (canViewCatalog(user) && (await catalogData()).products.find((x) => x.id === id)?.name) || "Dịch vụ & giá" };
}

const SEASON_COLOR: Record<Season, string> = { NORMAL: "bg-sky-400/70", PEAK: "bg-amber-500", TET: "bg-rose-500" };

/** Một dòng Lịch sử thay đổi. Nhật ký cũ có thể thiếu trường → bỏ phần thiếu, không in "undefined" */
function historyLabel(action: string, dt: Record<string, unknown>): React.ReactNode {
  const amount = (v: unknown, cur: unknown = dt.currency) => (v === null || v === undefined || Number.isNaN(Number(v)) ? "—" : `${showNum(Number(v), cur === "USD" ? "USD" : "VND")}${cur === "USD" ? " USD" : ""}`);
  const span = (x: Record<string, unknown>) => [SEASON_LABEL[x.season as Season], x.dayType ? DAY_TYPE_LABEL[x.dayType as DayType]?.toLowerCase() : "", x.validFrom ? `${fmtDate(String(x.validFrom))}${x.validTo ? ` – ${fmtDate(String(x.validTo))}` : ""}` : ""].filter(Boolean).join(" ");
  const pct = `${Number(dt.percent) >= 0 ? "+" : ""}${String(dt.percent)}%`;
  switch (action) {
    case "price.update": return <>Sửa giá {span(dt)}: {amount(dt.from)} → <b>{amount(dt.to)}</b></>;
    case "price.create": return <>Thêm giá {span(dt)}: <b>{amount(dt.cost ?? dt.to)}</b></>;
    case "price.delete": return <>Xoá giá {span(dt)} ({amount(dt.cost)})</>;
    case "price.move": return <>Đổi khung giá {span((dt.was ?? {}) as Record<string, unknown>)} → <b>{span(dt)}</b> ({amount(dt.cost)})</>;
    case "price.copy": return <>Chép giá tới hết {String(dt.untilYear)} ({pct}): {String(dt.rows)} dòng</>;
    case "price.copy_year": return <>Chép giá {String(dt.from)} → {String(dt.to)} ({pct}, {String(dt.rows)} dòng)</>;
    case "price.import": {
      const ch = Array.isArray(dt.changes) ? (dt.changes as { label: string; from: string; to: string }[]) : [];
      return <>Nhập file{dt.supplier ? ` (giá của ${String(dt.supplier)})` : ""}{ch.length ? <>: {ch.map((x, i) => <span key={i}>{i > 0 && "; "}{x.label} {x.from || "—"} → <b>{x.to || "bỏ"}</b></span>)}</> : `: ${String(dt.rows)} dòng giá`}</>;
    }
    case "create": case "import_create": return "Tạo dịch vụ";
    default: return "Sửa thông tin";
  }
}

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ year?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  if (!canViewCatalog(user)) notFound();
  const d = await dbWithCatalog();
  const p = d.products.find((x) => x.id === id);
  if (!p) notFound();
  const today = todayISO();
  const manage = canManageCatalog(user);
  const supplier = d.suppliers.find((s) => s.id === p.supplierId);
  const allPrices = d.productPrices.filter((x) => x.productId === p.id);
  const prices = standardPrices(allPrices).sort((a, b) => a.validFrom.localeCompare(b.validFrom) || a.season.localeCompare(b.season));
  const overlaps = overlappingPrices(prices);
  const overlapIds = new Set(overlaps.flat().map((x) => x.id));
  const gaps = uncoveredRanges(prices, today, addDays(today, 365), addDays);
  const years = [...new Set(prices.map((x) => Number(x.validFrom.slice(0, 4))))].sort();
  const thisYear = Number(today.slice(0, 4));
  const stripYears = [thisYear, thisYear + 1];
  const general = prices.filter((x) => x.minPax === undefined && x.maxPax === undefined && x.dayType !== "WEEKEND");
  const history = (await auditFor([p.id])).reverse().slice(0, 20);
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const cities = await citiesData();
  // NCC cung cấp (D22 GĐ2): dịch vụ chung có thể nhiều NCC, mỗi NCC một bảng giá riêng
  const rates = canEditSupplierRates(user);
  const links = d.supplierProducts.filter((l) => l.productId === p.id && l.active).sort((a, b) => Number(b.preferred) - Number(a.preferred));
  const supPrices = (sid: string) => allPrices.filter((x) => x.supplierId === sid).sort((a, b) => a.validFrom.localeCompare(b.validFrom) || a.season.localeCompare(b.season));
  const supplierOptions: SupplierOption[] = rates && !p.supplierId
    ? d.suppliers.filter((s) => selectableSupplier(s) && !links.some((l) => l.supplierId === s.id)).map((s) => ({ id: s.id, name: s.name, code: s.code, types: supplierTypes(s), status: supplierStatus(s) }))
    : [];
  const room = p.category === "HOTEL" || p.category === "CRUISE";
  const base = room ? serviceBaseName(p.name, p.optionLabel) : serviceName(p);
  const roomLabel = room ? optionLabelOf(p, base) || p.name : "";
  const priceText = (x: Pick<ProductPrice, "cost" | "currency">) => `${showNum(Number(x.cost), x.currency ?? "VND")}${x.currency === "USD" ? " USD" : ""}`;
  // Giá xe tự sinh: không thêm / sửa / xoá ở đây (server cũng chặn). Hạng phòng: Ops Manager sửa được như ở lưới giá của NCC
  const auto = isAutoPriced(p), editPrices = !auto && canEditServiceOptions(user, p);

  const cabin = asksCabinUnit(p) ? cabinUnitNo(p) : undefined;
  return (
    <>
      <PageHeader
        title={room ? `${base} · ${roomLabel}` : base}
        crumbs={[{ href: `/catalog?tab=${catalogTabOf(p.category).key}`, label: "Dịch vụ & giá" }]}
        actions={manage && !p.transportFee ? <ProductDialog p={p} suppliers={d.suppliers.map(({ id, name, active }) => ({ id, name, active }))} cities={cities} /> : undefined}
      />
      <PageBody>
        <div className={cn(LINE_BOX, "flex flex-wrap items-center gap-2 text-sm")}>
          {p.code && <span className="font-mono text-muted-foreground">{p.code}</span>}
          <ToneBadge t="blue">{PRODUCT_CATEGORY_LABEL[p.category]}</ToneBadge>
          {p.region && <ToneBadge t="gray">{REGION_LABEL[p.region]}</ToneBadge>}
          <span className="text-muted-foreground">Đơn vị: <b className="text-foreground">{p.category === "CRUISE" && p.perPax && p.perPax > 1 ? `cabin ${p.perPax} khách${p.perPaxAuto ? " (theo ghi chú giá)" : ""}` : cabinUnit(p) || UNIT_LABEL[p.unit]}</b>{p.perPaxUnclear && <span className="text-amber-700 dark:text-amber-300"> — chưa rõ giá cabin hay giá khách, chọn ở Sửa › Giá tính theo</span>}</span>
          {p.vehicle && <span className="text-muted-foreground">· {p.vehicle}</span>}
          {p.km ? <span className="text-muted-foreground">· {p.km} km</span> : null}
          {supplier && <span className="text-muted-foreground">· NCC: <Link href={`/suppliers/${supplier.id}?tab=services`} className="font-medium text-foreground hover:underline">{supplier.name}</Link></span>}
          {!p.active && <ToneBadge t="gray">Ngưng dùng</ToneBadge>}
        </div>
        {auto && (
          <Alert>
            <AlertTitle>{p.transportFee ? "Tự tính từ biểu giá nhà xe" : "Giá xe tự tính từ định mức"}</AlertTitle>
            <AlertDescription>
              <div>{p.transportFee ? "Giá sinh từ phụ phí trong biểu giá nhà xe, sửa ở biểu giá." : "Giá chuẩn = km × đơn giá của miền, hoặc giá trọn của tuyến, sửa ở tab Xe. Giá nhà xe sửa ở biểu giá."}</div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {!p.transportFee && <Link href={`/catalog?tab=transport&q=${encodeURIComponent(base)}`} className="font-medium text-primary hover:underline">Mở tab Xe</Link>}
                {links.map((l) => {
                  const sup = d.suppliers.find((x) => x.id === l.supplierId);
                  return sup ? <Link key={l.id} href={tariffHref(sup.id)} className="font-medium text-primary hover:underline">Biểu giá {sup.name}{l.preferred ? " (ưu tiên)" : ""}</Link> : null;
                })}
              </div>
            </AlertDescription>
          </Alert>
        )}
        {p.ruleNote && <p className="rounded-md border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-500/10">⚠ {p.ruleNote}</p>}

        {(overlaps.length > 0 || gaps.length > 0) && p.active && (
          <Alert>
            <AlertTriangle />
            <AlertTitle>Cần kiểm tra bảng giá</AlertTitle>
            <AlertDescription>
              {overlaps.length > 0 && <div>{overlaps.length} cặp dòng giá cùng mùa, cùng loại ngày bị chồng thời gian (tô vàng bên dưới) — app lấy dòng bắt đầu muộn hơn; cùng ngày bắt đầu thì lấy giá cao hơn. Xoá dòng sai (vd. giá giường phụ nhập lẫn giá cabin).</div>}
              {gaps.length > 0 && <div>Chưa có giá trong 12 tháng tới: {gaps.map(([a, b]) => `${fmtDate(a)} – ${fmtDate(b)}`).join("; ")}{prices.length > 0 && " — báo giá tự lấy giá cùng ngày năm trước"}.</div>}
            </AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Lịch giá<InfoTip>Giá ngày thường áp dụng cho từng ngày (không tính dòng cuối tuần / theo số khách).</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {stripYears.map((y) => {
              const days: { date: string; season?: Season; cost?: number; currency?: "VND" | "USD" }[] = [];
              for (let dt = `${y}-01-01`; dt <= `${y}-12-31`; dt = addDays(dt, 1)) {
                const pr = priceFor(general, "PAX", dt);
                days.push({ date: dt, season: pr?.season, cost: pr?.cost, currency: pr?.currency });
              }
              return (
                <div key={y}>
                  <div className="mb-1 text-xs font-medium">{y}</div>
                  <div className="flex h-6 overflow-hidden rounded" role="img" aria-label={`Lịch giá năm ${y}`}>
                    {days.map((x) => (
                      <div key={x.date} title={`${fmtDate(x.date)}: ${x.season ? `${SEASON_LABEL[x.season]} · ${priceText({ cost: x.cost ?? 0, currency: x.currency })}` : "chưa có giá"}`} className={cn("h-full flex-1", x.season ? SEASON_COLOR[x.season] : "bg-muted", x.date === today && "ring-2 ring-foreground ring-inset")} />
                    ))}
                  </div>
                  <div className="mt-0.5 grid grid-cols-12 text-[10px] text-muted-foreground">
                    {Array.from({ length: 12 }, (_, i) => <span key={i}>T{i + 1}</span>)}
                  </div>
                </div>
              );
            })}
            <div className="flex flex-wrap gap-3 text-xs">
              {(["NORMAL", "PEAK", "TET"] as Season[]).map((s) => <span key={s} className="inline-flex items-center gap-1"><span className={cn("size-3 rounded-sm", SEASON_COLOR[s])} />{SEASON_LABEL[s]}</span>)}
              <span className="inline-flex items-center gap-1"><span className="size-3 rounded-sm bg-muted" />Chưa có giá</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="max-sm:col-span-2">{supplier ? "Bảng giá" : "Bảng giá chuẩn"} ({prices.length} dòng)<InfoTip>{supplier ? "Dịch vụ riêng của NCC: bảng giá này vừa dùng để báo giá vừa là giá NCC khi điều tour. " : "Giá chuẩn dùng để báo giá; giá riêng từng NCC ở thẻ “Nhà cung cấp” bên dưới. "}Giá trong báo giá sẽ được chụp lại lúc báo — sửa giá ở đây không làm đổi báo giá đã gửi.</InfoTip></CardTitle>
            {editPrices && (
              <CardAction className="flex flex-wrap gap-2 max-sm:col-start-1 max-sm:row-start-2 max-sm:justify-self-start">
                {years.length > 0 && manage && <CopyPricesButton scope={{ productId: p.id }} what={p.name} year={thisYear} />}
                <PriceDialog productId={p.id} defaultYear={years.at(-1) ?? thisYear} allowUsd={!!supplier} cabin={cabin} />
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Mùa</TableHead>
                  <TableHead>Thời gian</TableHead>
                  <TableHead>Áp dụng</TableHead>
                  <TableHead>Số khách</TableHead>
                  <TableHead className="text-right">Giá vốn</TableHead>
                  <TableHead>Ghi chú</TableHead>
                  {editPrices && <TableHead className="w-24 pr-6" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {prices.map((x) => {
                  const now = x.validFrom <= today && today <= x.validTo;
                  return (
                    <TableRow key={x.id} className={cn(overlapIds.has(x.id) && "bg-amber-50 dark:bg-amber-500/10", x.validTo < today && "text-muted-foreground")}>
                      <TableCell className="pl-6"><span className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 rounded-sm", SEASON_COLOR[x.season])} />{SEASON_LABEL[x.season]}</span></TableCell>
                      <TableCell className="whitespace-nowrap">{fmtDate(x.validFrom)} – {fmtDate(x.validTo)} {now && <ToneBadge t="green" className="ml-1">Đang áp dụng</ToneBadge>}</TableCell>
                      <TableCell>{DAY_TYPE_LABEL[x.dayType]}</TableCell>
                      <TableCell>{x.minPax !== undefined || x.maxPax !== undefined ? `${x.minPax ?? 1}–${x.maxPax ?? "∞"}` : "Mọi"}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{priceText(x)}{cabin ? <span className="text-xs font-normal text-muted-foreground"> / {cabinUnit(p)}</span> : null}{x.paxType && x.paxType !== "ALL" && <div className="text-xs font-normal text-muted-foreground">{PAX_TYPE_LABEL[x.paxType]}</div>}</TableCell>
                      <TableCell className="max-w-48 truncate text-sm text-muted-foreground" title={x.note}>{x.note}</TableCell>
                      {editPrices && (
                        <TableCell className="pr-6 text-right">
                          <PriceDialog productId={p.id} price={x} defaultYear={thisYear} allowUsd={!!supplier} cabin={cabin} />
                          <DeletePriceButton productId={p.id} id={x.id} />
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
                {prices.length === 0 && <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Chưa có giá</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {!supplier && (
          <Card>
            <CardHeader>
              <CardTitle>Nhà cung cấp ({links.length})<InfoTip>NCC ★ ưu tiên được chọn sẵn khi tạo dịch vụ điều tour, kèm giá của NCC đó (USD đổi theo tỷ giá). NCC chưa có giá thì điều tour giữ giá vốn lúc báo giá.</InfoTip></CardTitle>
              {rates && !auto && <CardAction><LinkSupplierDialog productId={p.id} suppliers={supplierOptions} /></CardAction>}
            </CardHeader>
            <CardContent className="space-y-4">
              {links.length === 0 && <p className="text-sm text-muted-foreground">Chưa gắn NCC nào.</p>}
              {links.map((l) => {
                const sp = d.suppliers.find((x) => x.id === l.supplierId);
                if (!sp) return null;
                const rows = supPrices(sp.id);
                const cur = priceFor(rows, p.unit, today, undefined, { supplierId: sp.id });
                return (
                  <div key={l.id} className="rounded-md border">
                    <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
                      <Link href={`/suppliers/${sp.id}?tab=services`} className="font-medium hover:underline">{sp.name}</Link>
                      <span className="font-mono text-xs text-muted-foreground">{sp.code}</span>
                      {l.preferred && <ToneBadge t="amber">★ Ưu tiên</ToneBadge>}
                      {l.supplierRef && <span className="text-xs text-muted-foreground">Mã NCC: {l.supplierRef}</span>}
                      <span className="ml-auto text-sm">{cur ? <>Hôm nay: <b className="tabular-nums">{priceText(cur)}</b></> : <span className="text-muted-foreground">Chưa có giá hôm nay</span>}</span>
                      {rates && (
                        <span className="flex items-center gap-1">
                          {auto ? <Button asChild size="sm" variant="outline"><Link href={tariffHref(sp.id)}>Biểu giá</Link></Button> : <><PriceDialog productId={p.id} defaultYear={thisYear} supplier={{ id: sp.id, name: sp.name }} allowUsd trigger={<Button size="sm" variant="outline"><Plus /> Giá</Button>} />
                          <LinkActions linkId={l.id} preferred={l.preferred} label={sp.name} /></>}
                        </span>
                      )}
                    </div>
                    {rows.length > 0 && (
                      <Table>
                        <TableBody>
                          {rows.map((x) => (
                            <TableRow key={x.id} className={cn(x.validTo < today && "text-muted-foreground")}>
                              <TableCell className="pl-3"><span className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 rounded-sm", SEASON_COLOR[x.season])} />{SEASON_LABEL[x.season]}</span></TableCell>
                              <TableCell className="whitespace-nowrap">{fmtDate(x.validFrom)} – {fmtDate(x.validTo)}</TableCell>
                              <TableCell>{DAY_TYPE_LABEL[x.dayType]}{x.paxType && x.paxType !== "ALL" ? ` · ${PAX_TYPE_LABEL[x.paxType]}` : ""}</TableCell>
                              <TableCell>{x.minPax !== undefined || x.maxPax !== undefined ? `${x.minPax ?? 1}–${x.maxPax ?? "∞"} khách` : ""}</TableCell>
                              <TableCell className="text-right font-medium tabular-nums">{priceText(x)}{x.vatIncluded === true ? <span className="text-xs font-normal text-muted-foreground"> gồm VAT</span> : null}</TableCell>
                              {rates && !auto && (
                                <TableCell className="pr-3 text-right">
                                  <PriceDialog productId={p.id} price={x} defaultYear={thisYear} supplier={{ id: sp.id, name: sp.name }} allowUsd />
                                  <DeletePriceButton productId={p.id} id={x.id} />
                                </TableCell>
                              )}
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Mô tả tiếng Anh<InfoTip>Dùng khi soạn chương trình gửi khách</InfoTip></CardTitle></CardHeader>
            <CardContent>{p.descriptionEn ? <p className="text-sm whitespace-pre-wrap">{p.descriptionEn}</p> : <p className="text-sm text-muted-foreground">Chưa có.</p>}</CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Lịch sử thay đổi</CardTitle></CardHeader>
            <CardContent>
              <ul className="space-y-2 text-sm">
                {history.length === 0 && <li className="text-muted-foreground">Chưa có thay đổi nào.</li>}
                {history.map((h) => {
                  const label = historyLabel(h.action, (h.detail ?? {}) as Record<string, unknown>);
                  return (
                    <li key={h.id}>
                      <div>{label}</div>
                      <div className="text-xs text-muted-foreground">{fmtDateTime(h.createdAt)} · {users.get(h.userId ?? "") ?? "Hệ thống"}</div>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        </div>
      </PageBody>
    </>
  );
}
