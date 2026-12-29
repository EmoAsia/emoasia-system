import Link from "next/link";
import { Delta } from "@/components/delta";
import { Metric, MetricRow, Section } from "@/components/lean";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtMonth } from "@/lib/domain/dates";
import { monthRange, shiftMonth } from "@/lib/domain/period";
import { channelGroups, figureSpan, periodRows, tourFigures, type FigureDate, type FigureView } from "@/lib/domain/tour-figures";
import type { User } from "@/lib/domain/types";
import { money, moneyShort, pct } from "@/lib/format";
import { listHref } from "@/lib/list-view";
import { cn } from "@/lib/utils";
import { FiguresBar } from "./figures-bar";

export type FigureParams = Partial<Record<"m" | "y" | "t" | "by" | "s" | "est" | "cost" | "com", string | string[]>>;

const text = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const num = (v: string | string[] | undefined, max: number): number | null => {
  const n = text(v) ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
};
const avg = (n: number, by: number) => (by ? money(n / by) : "—");
const signed = (n: number) => (n ? moneyShort(n) : "—");

/** Doanh thu, lợi nhuận, hoa hồng, số trung bình và dự kiến theo tháng — bộ số của dashboard cũ */
export function FiguresCard({ views, names, partners, today, sp }: { /** Đại lý: id → tên */ partners: Map<string, string>; views: FigureView[]; names: Map<User["id"], string>; today: string; sp: FigureParams }) {
  const by: FigureDate = sp.by === "startDate" || sp.by === "closedAt" ? sp.by : "endDate";
  const span = figureSpan(sp.y, sp.t, today), { months } = span, current = today.slice(0, 7);
  const years = [...new Set([...views.map((v) => v.booking[by].slice(0, 4)), current.slice(0, 4), ...(months ? [span.year] : [])])].sort().reverse();
  const sales = [...new Set(views.map((v) => v.booking.salesId))].filter((id) => names.has(id)).map((id) => ({ value: id, label: names.get(id)! })).sort((a, b) => a.label.localeCompare(b.label, "vi"));
  const salesIds = text(sp.s).split(",").filter((id) => sales.some((x) => x.value === id));
  const est = num(sp.est, 100), cost = num(sp.cost, 1e12), com = sp.com !== "0";
  const of = (ms?: string[], vs = views) => tourFigures(vs, { months: ms, by, salesIds, marginPct: est, monthlyCost: cost, deductCommission: com }, today);
  const f = of(months);

  // Tách theo kênh bán, B2B tách tiếp từng đại lý; toàn B2C thì không cần bảng
  const byChannel = channelGroups(views, partners).map((g) => ({ ...g, f: of(months, g.views) })).filter((g) => g.f.bookings);

  // So kỳ liền trước cùng độ dài; theo ngày chốt thì kỳ đang chạy mới có một phần nên không so
  const before = months?.map((m) => shiftMonth(m, -months.length));
  const last = before && months![0] <= current && (by !== "closedAt" || months!.at(-1)! < current) ? of(before) : undefined;
  const beforeLabel = !before ? "" : before.length === 12 ? before[0].slice(0, 4) : before.length === 3 ? `Q${Math.ceil(Number(before[2].slice(5)) / 3)}` : `T${Number(before[0].slice(5))}`;
  const delta = (k: "revenue" | "gross") => last && <Delta cur={f[k]} prev={last[k]} label={beforeLabel} />;
  const list = salesIds.length < 2 ? listHref("/bookings", { ...(months && { per: `custom:${monthRange(months[0])[0]}:${monthRange(months.at(-1)!)[1]}`, pf: by }), quick: "live", "f.salesId": salesIds[0] }) : undefined;
  const note = [f.estimated > 0 && `${f.estimated} booking tạm tính ${pct(est)}`, f.noCost > 0 && `${f.noCost} booking chưa có chi phí`].filter(Boolean).join(" · ");
  // Cả năm → 12 tháng của năm; tất cả → từng năm; một tháng / quý → quanh tháng này để thấy các tháng tới
  const periods = !months ? years : months.length === 12 ? months : undefined, now = months ? current : current.slice(0, 4);
  const rows = periodRows(views, today, { by, salesIds, marginPct: est }, periods), max = Math.max(1, ...rows.map((r) => r.revenue));
  return (
    <>
      <Section
        title={`Doanh thu và lợi nhuận · ${span.label}`}
        info="Tính cả tour chưa đi và chưa gửi điều hành; không tính booking huỷ, giữ chỗ. Lọc sales theo sales chính. Lệch với Tài chính › Lãi tour ở doanh thu: bên đó cộng chênh tỷ giá, phí thanh toán, thu khác, phí huỷ và bỏ booking chưa gửi điều hành."
        bodyClassName="space-y-3"
      >
        <FiguresBar span={span} years={years} by={by} sales={sales} salesIds={salesIds} est={est} cost={cost} com={com} />
        <MetricRow>
          <Metric label="Booking" value={list ? <Link href={list} className="hover:underline">{f.bookings}</Link> : f.bookings} hint={f.upcoming > 0 && `${f.upcoming} chưa đi`} />
          <Metric label="Số khách" value={f.pax} />
          <Metric label="Doanh thu" value={money(f.revenue)} hint={delta("revenue")} info="Tổng giá bán, booking USD quy đổi theo tỷ giá booking." className="max-sm:col-span-2 max-sm:border-l-0!" />
        </MetricRow>
        <MetricRow>
          <Metric label="Biên lợi nhuận" value={pct(f.marginPct)} hint={note && <span className="text-amber-700" title={note}>{note}</span>} info="Lợi nhuận gộp / doanh thu của các booking đã có chi phí. Nhập Biên ước tính thì tour chưa đi và booking chưa có chi phí tính theo % đó; tour đã đi giữ số thật." />
          <Metric label="Lợi nhuận gộp" value={money(f.gross)} tone={f.gross < 0 ? "bad" : undefined} hint={delta("gross")} />
          <Metric label="Hoa hồng sales" value={money(f.commission)} info="Sales chính và sales hỗ trợ, theo tỷ lệ tại ngày chốt." />
          <Metric label="Lợi nhuận ròng" value={money(f.net)} tone={f.net < 0 ? "bad" : undefined}
            hint={[com ? "đã trừ hoa hồng" : "chưa trừ hoa hồng", cost ? `chi phí ${money(cost)} × ${f.months} tháng` : "chưa trừ chi phí công ty"].join(" · ")}
            info="Lợi nhuận gộp − hoa hồng − chi phí ước tính. Số theo chi phí và bảng lương thật xem ở Tài chính › Báo cáo tháng." />
        </MetricRow>
        <MetricRow>
          <Metric label="Khách / booking" value={f.bookings ? (f.pax / f.bookings).toLocaleString("vi-VN", { maximumFractionDigits: 1 }) : "—"} />
          <Metric label="Doanh thu / khách" value={avg(f.revenue, f.pax)} />
          <Metric label="Hoa hồng / booking" value={avg(f.commission, f.bookings)} className="max-sm:col-span-2 max-sm:border-l-0!" />
        </MetricRow>
        {f.months > 1 && (
          <MetricRow>
            <Metric label="Doanh thu / tháng" value={avg(f.revenue, f.months)} info={`Chia cho ${f.months} tháng${months && months.length < 12 ? "" : " có booking"}.`} />
            <Metric label="Lợi nhuận gộp / tháng" value={avg(f.gross, f.months)} />
            <Metric label="Lợi nhuận ròng / tháng" value={avg(f.net, f.months)} />
            <Metric label="Hoa hồng / tháng" value={avg(f.commission, f.months)} />
          </MetricRow>
        )}
      </Section>

      {byChannel.some((g) => g.channel !== "B2C") && (
        <Section title={`Theo kênh bán · ${span.label}`} info="Theo ngày, Sales và Biên ước tính đã chọn ở trên. Biên và lợi nhuận tính trên booking đã có chi phí.">
          <div className="relative overflow-x-auto rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Kênh bán</TableHead>
                  <TableHead className="text-right">Booking</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Khách</TableHead>
                  <TableHead className="text-right">Doanh thu</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Tỷ trọng</TableHead>
                  <TableHead className="text-right">Lợi nhuận gộp</TableHead>
                  <TableHead className="pr-4 text-right">Biên</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {byChannel.map((g) => (
                  <TableRow key={g.key}>
                    <TableCell className="pl-4">{g.label}</TableCell>
                    <TableCell className="text-right tabular-nums">{g.f.bookings}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{g.f.pax}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{signed(g.f.revenue)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{f.revenue ? pct((g.f.revenue / f.revenue) * 100) : "—"}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", g.f.gross < 0 && "text-rose-700")}>{g.f.marginPct === null ? "—" : moneyShort(g.f.gross)}{g.f.noCost > 0 && <div className="text-xs text-amber-700">{g.f.noCost} chưa có chi phí</div>}</TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">{pct(g.f.marginPct)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Section>
      )}

      <Section
        title={!months ? "Theo năm" : periods ? `Theo tháng · ${span.label}` : "Dự kiến theo tháng"}
        info="Theo ngày, Sales và Biên ước tính đã chọn ở trên. Còn thu: tiền khách chưa trả. Còn chi: chi phí tour chưa trả NCC, guide; tour chưa đi có Biên ước tính thì lấy giá bán trừ lợi nhuận ước tính. Tiền xếp vào tháng của tour, không theo hạn từng đợt; chưa gồm hoa hồng, lương, chi phí công ty."
      >
        <div className="relative overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{months ? "Tháng" : "Năm"}</TableHead>
                <TableHead className="text-right">Booking</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Khách</TableHead>
                <TableHead className="hidden w-[16%] lg:table-cell"><span className="sr-only">Biểu đồ doanh thu</span></TableHead>
                <TableHead className="text-right">Doanh thu</TableHead>
                <TableHead className="text-right">Lợi nhuận gộp</TableHead>
                <TableHead className="text-right">Còn thu</TableHead>
                <TableHead className="text-right">Còn chi</TableHead>
                <TableHead className="pr-4 text-right">Thu − chi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const why = [r.estimated > 0 && `${r.estimated} tạm tính`, r.noCost > 0 && `${r.noCost} chưa có chi phí`].filter(Boolean).join(" · "), left = r.cashIn - r.cashOut;
                return (
                  <TableRow key={r.period} className={cn(r.period === now && "bg-muted/40")}>
                    <TableCell className="pl-4 whitespace-nowrap">{months ? fmtMonth(r.period) : r.period}{r.period === now && <span className="text-xs text-muted-foreground"> · nay</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.tours || "—"}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{r.pax || "—"}</TableCell>
                    <TableCell className="hidden lg:table-cell" aria-hidden><div className={cn("h-2 rounded", r.period > now ? "bg-primary/40" : "bg-primary/80")} style={{ width: `${(r.revenue / max) * 100}%` }} /></TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{signed(r.revenue)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", (r.profit ?? 0) < 0 && "text-rose-700")}>{r.profit === null ? "—" : moneyShort(r.profit)}{why && <div className="text-xs text-amber-700">{why}</div>}</TableCell>
                    <TableCell className="text-right tabular-nums">{signed(r.cashIn)}</TableCell>
                    <TableCell className="text-right tabular-nums">{signed(r.cashOut)}</TableCell>
                    <TableCell className={cn("pr-4 text-right font-medium tabular-nums", left < 0 && "text-rose-700")}>{signed(left)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Section>
    </>
  );
}
