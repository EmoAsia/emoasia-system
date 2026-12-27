import Link from "next/link";
import { Delta } from "@/components/delta";
import { Metric, MetricRow, Section } from "@/components/lean";
import { ParamFilter } from "@/components/param-filter";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtMonth } from "@/lib/domain/dates";
import { shiftMonth } from "@/lib/domain/period";
import { FIGURE_DATES, FIGURE_KEYS, monthRows, monthsLabel, monthsRange, tourFigures, type FigureDate, type FigureMonths, type FigureView } from "@/lib/domain/tour-figures";
import type { User } from "@/lib/domain/types";
import { money, moneyShort, pct } from "@/lib/format";
import { listHref } from "@/lib/list-view";
import { cn } from "@/lib/utils";
import { FiguresBar } from "./figures-bar";

export type FigureParams = Partial<Record<"m" | FigureDate | "by" | "s" | "est" | "cost" | "com", string | string[]>>;

const text = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const num = (v: string | string[] | undefined, max: number): number | null => {
  const n = text(v) ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
};
const avg = (n: number, by: number) => (by ? money(n / by) : "—");
const signed = (n: number) => (n ? moneyShort(n) : "—");

/** Doanh thu, lợi nhuận, hoa hồng, số trung bình và dự kiến theo tháng — bộ số của dashboard cũ */
export function FiguresCard({ views, names, month, today, sp }: { views: FigureView[]; names: Map<User["id"], string>; month: string; today: string; sp: FigureParams }) {
  const picked: FigureMonths = {};
  for (const k of FIGURE_KEYS) {
    const ms = [...new Set(text(sp[k]).split(",").filter((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m)))];
    if (ms.length) picked[k] = ms;
  }
  // Chưa chọn tháng nào: theo tháng ở đầu trang
  const months: FigureMonths = Object.keys(picked).length ? picked : { endDate: [month] };
  const options = Object.fromEntries(FIGURE_KEYS.map((k) => [k, [...new Set([...views.map((v) => v.booking[k].slice(0, 7)), month, ...(months[k] ?? [])])].sort().reverse()])) as Record<FigureDate, string[]>;
  const sales = [...new Set(views.map((v) => v.booking.salesId))].filter((id) => names.has(id)).map((id) => ({ value: id, label: names.get(id)! })).sort((a, b) => a.label.localeCompare(b.label, "vi"));
  const salesIds = text(sp.s).split(",").filter((id) => sales.some((x) => x.value === id));
  const est = num(sp.est, 100), cost = num(sp.cost, 1e12), com = sp.com !== "0";
  const by = FIGURE_KEYS.find((k) => k === sp.by) ?? "endDate";
  const of = (ms: FigureMonths) => tourFigures(views, { months: ms, salesIds, marginPct: est, monthlyCost: cost, deductCommission: com }, today);
  const f = of(months);

  // So kỳ liền trước cùng độ dài và mở danh sách: chỉ khi lọc 1 loại ngày, các tháng liền nhau
  const keys = FIGURE_KEYS.filter((k) => months[k]), key = keys[0], own = months[key]!, range = keys.length === 1 ? monthsRange(own) : undefined;
  const before = own.map((m) => shiftMonth(m, -own.length));
  const last = range && range[0] <= today && (key !== "closedAt" || range[1] < today) ? of({ [key]: before }) : undefined;
  const delta = (k: "revenue" | "gross") => last && <Delta cur={f[k]} prev={last[k]} label={monthsLabel(before)} />;
  const list = range && salesIds.length < 2 ? listHref("/bookings", { per: `custom:${range.join(":")}`, pf: key, quick: "live", "f.salesId": salesIds[0] }) : undefined;
  const note = [f.estimated > 0 && `${f.estimated} booking tạm tính ${pct(est)}`, f.noCost > 0 && `${f.noCost} booking chưa có chi phí`].filter(Boolean).join(" · ");
  const rows = monthRows(views, today, { by, salesIds, marginPct: est }), max = Math.max(1, ...rows.map((r) => r.revenue)), current = today.slice(0, 7);
  return (
    <>
      <Section
        title={`Doanh thu và lợi nhuận · ${keys.map((k) => `${FIGURE_DATES[k]} ${monthsLabel(months[k]!)}`).join(" · ")}`}
        info="Tính cả tour chưa đi và chưa gửi điều hành; không tính booking huỷ, giữ chỗ. Chọn nhiều loại tháng thì booking phải khớp tất cả. Lọc sales theo sales chính. Lệch với Tài chính › Lãi tour ở doanh thu: bên đó cộng chênh tỷ giá, phí thanh toán, thu khác, phí huỷ và bỏ booking chưa gửi điều hành."
        bodyClassName="space-y-3"
      >
        <FiguresBar months={months} options={options} sales={sales} salesIds={salesIds} est={est} cost={cost} com={com} />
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
            <Metric label="Doanh thu / tháng" value={avg(f.revenue, f.months)} info={`Chia cho ${f.months} tháng đã chọn.`} />
            <Metric label="Lợi nhuận gộp / tháng" value={avg(f.gross, f.months)} />
            <Metric label="Lợi nhuận ròng / tháng" value={avg(f.net, f.months)} />
            <Metric label="Hoa hồng / tháng" value={avg(f.commission, f.months)} />
          </MetricRow>
        )}
      </Section>

      <Section
        title="Dự kiến theo tháng"
        info="Theo Sales và Biên ước tính ở trên. Còn thu: tiền khách chưa trả. Còn chi: chi phí tour chưa trả NCC, guide; tour chưa đi có Biên ước tính thì lấy giá bán trừ lợi nhuận ước tính. Tiền xếp vào tháng của tour, không theo hạn từng đợt; chưa gồm hoa hồng, lương, chi phí công ty."
        action={<ParamFilter param="by" label="Xếp theo" all={FIGURE_DATES.endDate} value={by === "endDate" ? "" : by} options={(["startDate", "closedAt"] as const).map((k) => ({ value: k, label: FIGURE_DATES[k] }))} />}
      >
        <div className="relative overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Tháng</TableHead>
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
                  <TableRow key={r.month} className={cn(r.month === current && "bg-muted/40")}>
                    <TableCell className="pl-4 whitespace-nowrap">{fmtMonth(r.month)}{r.month === current && <span className="text-xs text-muted-foreground"> · nay</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.tours || "—"}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{r.pax || "—"}</TableCell>
                    <TableCell className="hidden lg:table-cell" aria-hidden><div className={cn("h-2 rounded", r.month > current ? "bg-primary/40" : "bg-primary/80")} style={{ width: `${(r.revenue / max) * 100}%` }} /></TableCell>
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
