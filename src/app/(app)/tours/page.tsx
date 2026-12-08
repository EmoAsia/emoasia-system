import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { toursData } from "@/lib/data/tours";
import { REGIONS, REGION_LABEL, type Region } from "@/lib/domain/catalog";
import { priceFor, type ProductPrice } from "@/lib/domain/catalog";
import { addDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { defaultMargins } from "@/lib/domain/quote";
import { groupProducts } from "@/lib/domain/quote-auto";
import { durationLabel, isDayTour, normRegions, regionsLabel, tourDayCount, tourPriceGrid, type TourProduct } from "@/lib/domain/tour";
import { cn } from "@/lib/utils";
import { quotesEnabled } from "@/lib/features";
import { canManageTours, canViewTours } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { CreateTourButton } from "./create-tour-button";

export const metadata = { title: "Tour mẫu" };
export const dynamic = "force-dynamic";

export default async function ToursPage({ searchParams }: { searchParams: Promise<{ mien?: string; loai?: string }> }) {
  const sp = await searchParams;
  const sel = normRegions((sp.mien ?? "").split(","));
  const loai = sp.loai === "multi" || sp.loai === "day" ? sp.loai : "";
  const user = await requireUser();
  const d = await db();
  if (!quotesEnabled(d.settings) || !canViewTours(user)) notFound();
  const t = await toursData();
  const count = (id: string, xs: { tourProductId?: string }[]) => xs.filter((x) => x.tourProductId === id).length;
  const requestsBy = new Map<string, number>();
  for (const r of d.requests) if (r.tourProductId) requestsBy.set(r.tourProductId, (requestsBy.get(r.tourProductId) ?? 0) + 1);
  const quotesBy = new Map<string, number>();
  for (const q of d.quotes) if (q.sourceTourProductId) quotesBy.set(q.sourceTourProductId, (quotesBy.get(q.sourceTourProductId) ?? 0) + 1);

  // "Giá từ": tính trực tiếp từ danh mục (không lưu), ngày đến = hôm nay + 30
  const start = addDays(todayISO(), 30);
  const groupIndex = new Map(groupProducts(d.products).flatMap((g) => g.options.map((o) => [o.product.id, g] as const)));
  const pricesBy = new Map<string, ProductPrice[]>();
  for (const x of d.productPrices) pricesBy.set(x.productId, [...(pricesBy.get(x.productId) ?? []), x]);
  const priceRange = (x: TourProduct) => {
    const lines = t.lines.filter((l) => l.tourProductId === x.id);
    if (lines.length === 0) return "—";
    const g = tourPriceGrid(lines, tourDayCount(x.durationDays), {
      paxList: [2, 10],
      priceOf: (pid, unit, dayNo, n) => priceFor(pricesBy.get(pid) ?? [], unit, dayNo ? addDays(start, dayNo - 1) : start, n)?.cost,
      groupOf: (pid) => groupIndex.get(pid),
      margins: (n) => defaultMargins(n, d.settings),
      usdRate: d.settings.usdRate,
      vehicleRules: d.settings.vehicleRules,
    });
    const warn = g.some((r) => r.missing > 0) ? " *" : "";
    return <span title={warn ? "Có dịch vụ chưa có giá vốn" : undefined}>USD {g[1].pricePerPaxUsd} – {g[0].pricePerPaxUsd}{warn}</span>;
  };

  const table = (list: TourProduct[], empty: string) =>
    list.length === 0 ? (
      <p className="px-6 text-sm text-muted-foreground">{empty}</p>
    ) : (
      <div className="overflow-x-auto">
        <Table className="min-w-[50rem]">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">Tour</TableHead>
              <TableHead>Số ngày</TableHead>
              <TableHead>Miền</TableHead>
              <TableHead className="text-right">Dịch vụ</TableHead>
              <TableHead className="text-right" title={`Giá / khách (USD) đoàn 10 → 2 khách, phòng đôi, ngày đến ${fmtDate(start)}`}>Giá / khách</TableHead>
              <TableHead className="text-right" title="Số request chọn tour này ở ô Ref package">Request</TableHead>
              <TableHead className="pr-6 text-right" title="Số báo giá soạn từ tour này">Báo giá</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((x) => (
              <TableRow key={x.id} className={x.active ? "" : "opacity-60"}>
                <TableCell className="pl-6">
                  <Link href={`/tours/${x.id}`} className="font-medium text-primary hover:underline">{x.name}</Link>
                  {x.code && <span className="ml-2 font-mono text-xs text-muted-foreground">{x.code}</span>}
                  {!x.active && <span className="ml-2"><ToneBadge t="gray">Ngưng dùng</ToneBadge></span>}
                </TableCell>
                <TableCell>{durationLabel(x.durationDays)}</TableCell>
                <TableCell>{x.regions?.length ? regionsLabel(x.regions) : "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{count(x.id, t.lines) || "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{priceRange(x)}</TableCell>
                <TableCell className="text-right tabular-nums">{requestsBy.get(x.id) ?? 0}</TableCell>
                <TableCell className="pr-6 text-right tabular-nums">{quotesBy.get(x.id) ?? 0}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );

  // Lọc theo miền: tour có ít nhất 1 miền đang chọn
  const shown = sel.length ? t.tours.filter((x) => (x.regions ?? []).some((r) => sel.includes(r))) : t.tours;
  // Một danh sách: tour nhiều ngày trước, rồi ½ / 1 ngày; lọc theo số ngày
  const list = shown.filter((x) => (loai === "multi" ? !isDayTour(x) : loai === "day" ? isDayTour(x) : true));
  const present = REGIONS.filter((r) => t.tours.some((x) => x.regions?.includes(r)));
  const href = (r: Region) => {
    const next = sel.includes(r) ? sel.filter((x) => x !== r) : normRegions([...sel, r]);
    return qs({ mien: next.join(","), loai });
  };
  return (
    <>
      <PageHeader title="Tour mẫu" actions={canManageTours(user) ? <CreateTourButton /> : undefined} />
      <PageBody>
        {present.length > 1 && (
          <nav aria-label="Lọc theo miền" className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm text-muted-foreground">Miền:</span>
            <Link href={qs({ loai })} aria-current={sel.length === 0 ? "page" : undefined} className={chip(sel.length === 0)}>Tất cả</Link>
            {present.map((r) => (
              <Link key={r} href={href(r)} aria-current={sel.includes(r) ? "page" : undefined} className={chip(sel.includes(r))}>{REGION_LABEL[r]}</Link>
            ))}
          </nav>
        )}
        <nav aria-label="Lọc theo số ngày" className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm text-muted-foreground">Số ngày:</span>
          {([["", "Tất cả"], ["multi", "Nhiều ngày"], ["day", "½ / 1 ngày"]] as const).map(([k, label]) => (
            <Link key={k || "all"} href={qs({ mien: sel.join(","), loai: k })} aria-current={loai === k ? "page" : undefined} className={chip(loai === k)}>{label}</Link>
          ))}
        </nav>
        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Tour / chương trình mẫu ({list.length})<InfoTip>Tour nhiều ngày: request chọn ở ô Ref package → báo giá đầu tiên chép sẵn lịch trình, nội dung và dịch vụ. Mọi tour (kể cả ½ / 1 ngày) dùng được với nút “Chèn từ tour” ở từng ngày của báo giá / tour khác: chọn ngày cần lấy rồi chèn. Tạo nhanh: mở 1 báo giá đã soạn → “Lưu thành tour mẫu”.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="px-0">{table(list, "Chưa có tour mẫu.")}</CardContent>
        </Card>
      </PageBody>
    </>
  );
}

const chip = (on: boolean) =>
  cn("inline-flex h-7 items-center rounded-full border px-2.5 text-xs transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted");

/** Link /tours giữ bộ lọc */
const qs = (p: { mien?: string; loai?: string }) => {
  const u = new URLSearchParams();
  if (p.mien) u.set("mien", p.mien);
  if (p.loai) u.set("loai", p.loai);
  const q = u.toString().replace(/%2C/g, ",");
  return q ? `/tours?${q}` : "/tours";
};
