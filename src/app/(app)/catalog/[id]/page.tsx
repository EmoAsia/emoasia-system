import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { auditFor, db } from "@/lib/data/repo";
import {
  DAY_TYPE_LABEL, PRODUCT_CATEGORY_LABEL, REGION_LABEL, SEASON_LABEL, UNIT_LABEL, overlappingPrices, priceFor, uncoveredRanges, type Season,
} from "@/lib/domain/catalog";
import { addDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { canManageCatalog, canViewCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { citiesData } from "@/lib/data/cities";
import { CopyYearButton, DeletePriceButton, PriceDialog, ProductDialog } from "../catalog-client";

export const dynamic = "force-dynamic";

const SEASON_COLOR: Record<Season, string> = { NORMAL: "bg-sky-400/70", PEAK: "bg-amber-500", TET: "bg-rose-500" };
const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  if (!canViewCatalog(user)) notFound();
  const d = await db();
  const p = d.products.find((x) => x.id === id);
  if (!p) notFound();
  const today = todayISO();
  const manage = canManageCatalog(user);
  const supplier = d.suppliers.find((s) => s.id === p.supplierId);
  const prices = d.productPrices.filter((x) => x.productId === p.id).sort((a, b) => a.validFrom.localeCompare(b.validFrom) || a.season.localeCompare(b.season));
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

  return (
    <>
      <PageHeader
        title={p.name}
        crumbs={[{ href: "/catalog", label: "Danh mục & giá" }]}
        actions={manage ? <ProductDialog p={p} suppliers={d.suppliers} cities={cities} /> : undefined}
      />
      <PageBody>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <ToneBadge t="blue">{PRODUCT_CATEGORY_LABEL[p.category]}</ToneBadge>
          {p.region && <ToneBadge t="gray">{REGION_LABEL[p.region]}</ToneBadge>}
          <span className="text-muted-foreground">Đơn vị: <b className="text-foreground">{UNIT_LABEL[p.unit]}</b></span>
          {p.vehicle && <span className="text-muted-foreground">· {p.vehicle}</span>}
          {p.km ? <span className="text-muted-foreground">· {p.km} km</span> : null}
          {supplier && <span className="text-muted-foreground">· NCC: <b className="text-foreground">{supplier.name}</b></span>}
          {!p.active && <ToneBadge t="gray">Ngưng dùng</ToneBadge>}
        </div>
        {p.ruleNote && <p className="rounded-md border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-500/10">⚠ {p.ruleNote}</p>}

        {(overlaps.length > 0 || gaps.length > 0) && p.active && (
          <Alert>
            <AlertTriangle />
            <AlertTitle>Cần kiểm tra bảng giá</AlertTitle>
            <AlertDescription>
              {overlaps.length > 0 && <div>{overlaps.length} cặp dòng giá cùng mùa, cùng loại ngày bị chồng thời gian (tô vàng bên dưới) — app sẽ lấy dòng bắt đầu muộn hơn.</div>}
              {gaps.length > 0 && <div>Chưa có giá trong 12 tháng tới: {gaps.map(([a, b]) => `${fmtDate(a)} – ${fmtDate(b)}`).join("; ")}.</div>}
            </AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Lịch giá</CardTitle>
            <CardDescription>Giá ngày thường áp dụng cho từng ngày (không tính dòng cuối tuần / theo số khách).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {stripYears.map((y) => {
              const days: { date: string; season?: Season; cost?: number }[] = [];
              for (let dt = `${y}-01-01`; dt <= `${y}-12-31`; dt = addDays(dt, 1)) {
                const pr = priceFor(general, "PAX", dt);
                days.push({ date: dt, season: pr?.season, cost: pr?.cost });
              }
              return (
                <div key={y}>
                  <div className="mb-1 text-xs font-medium">{y}</div>
                  <div className="flex h-6 overflow-hidden rounded" role="img" aria-label={`Lịch giá năm ${y}`}>
                    {days.map((x) => (
                      <div key={x.date} title={`${fmtDate(x.date)}: ${x.season ? `${SEASON_LABEL[x.season]} · ${money(x.cost)}` : "chưa có giá"}`} className={cn("h-full flex-1", x.season ? SEASON_COLOR[x.season] : "bg-muted", x.date === today && "ring-2 ring-foreground ring-inset")} />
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
            <CardTitle>Bảng giá vốn ({prices.length} dòng)</CardTitle>
            <CardDescription>Giá trong báo giá sẽ được chụp lại lúc báo — sửa giá ở đây không làm đổi báo giá đã gửi.</CardDescription>
            {manage && (
              <CardAction className="flex gap-2">
                {years.length > 0 && <CopyYearButton from={years.at(-1)!} productId={p.id} label={`Chép sang ${years.at(-1)! + 1}`} />}
                <PriceDialog productId={p.id} defaultYear={years.at(-1) ?? thisYear} />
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
                  {manage && <TableHead className="w-24 pr-6" />}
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
                      <TableCell className="text-right font-medium tabular-nums">{money(x.cost)}</TableCell>
                      <TableCell className="max-w-48 truncate text-sm text-muted-foreground" title={x.note}>{x.note}</TableCell>
                      {manage && (
                        <TableCell className="pr-6 text-right">
                          <PriceDialog productId={p.id} price={x} defaultYear={thisYear} />
                          <DeletePriceButton productId={p.id} id={x.id} />
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
                {prices.length === 0 && <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Chưa có giá. {manage && "Bấm “Thêm dòng giá”."}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Mô tả tiếng Anh</CardTitle><CardDescription>Dùng khi soạn chương trình gửi khách</CardDescription></CardHeader>
            <CardContent>{p.descriptionEn ? <p className="text-sm whitespace-pre-wrap">{p.descriptionEn}</p> : <p className="text-sm text-muted-foreground">Chưa có.</p>}</CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Lịch sử thay đổi</CardTitle></CardHeader>
            <CardContent>
              <ul className="space-y-2 text-sm">
                {history.length === 0 && <li className="text-muted-foreground">Chưa có thay đổi nào.</li>}
                {history.map((h) => {
                  const dt = (h.detail ?? {}) as Record<string, unknown>;
                  const label =
                    h.action === "price.update" ? <>Sửa giá {SEASON_LABEL[dt.season as Season] ?? ""} từ {fmtDate(String(dt.validFrom))}: {money(Number(dt.from))} → <b>{money(Number(dt.to))}</b></>
                    : h.action === "price.create" ? <>Thêm giá {SEASON_LABEL[dt.season as Season] ?? ""} từ {fmtDate(String(dt.validFrom))}: <b>{money(Number(dt.cost))}</b></>
                    : h.action === "price.delete" ? <>Xoá giá {SEASON_LABEL[dt.season as Season] ?? ""} {fmtDate(String(dt.validFrom))} – {fmtDate(String(dt.validTo))} ({money(Number(dt.cost))})</>
                    : h.action === "price.copy_year" ? <>Chép giá {String(dt.from)} → {String(dt.to)} ({Number(dt.percent) >= 0 ? "+" : ""}{String(dt.percent)}%, {String(dt.rows)} dòng)</>
                    : h.action === "create" ? <>Tạo sản phẩm</>
                    : <>Sửa thông tin sản phẩm</>;
                  return (
                    <li key={h.id}>
                      <div>{label}</div>
                      <div className="text-xs text-muted-foreground">{timeFmt.format(new Date(h.createdAt))} · {users.get(h.userId ?? "") ?? "Hệ thống"}</div>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        </div>
        <Link href="/catalog" className="text-sm text-muted-foreground hover:underline">← Về danh mục</Link>
      </PageBody>
    </>
  );
}
