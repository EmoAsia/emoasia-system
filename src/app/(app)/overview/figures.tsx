import Link from "next/link";
import { Delta } from "@/components/delta";
import { Metric, MetricRow, Section } from "@/components/lean";
import type { User } from "@/lib/domain/types";
import { FIGURE_DATES, FIGURE_SPANS, figurePeriod, tourFigures, type FigureDate, type FigureSpan, type FigureView } from "@/lib/domain/tour-figures";
import { money, pct } from "@/lib/format";
import { listHref } from "@/lib/list-view";
import { FiguresBar } from "./figures-bar";

export type FigureParams = Partial<Record<"m" | "k" | "from" | "to" | "by" | "s" | "est" | "cost" | "com", string>>;

const pick = <K extends string>(v: string | undefined, all: Record<K, string>, fallback: K): K => (v && Object.hasOwn(all, v) ? (v as K) : fallback);
const num = (v: string | undefined, max: number): number | null => {
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
};
const avg = (n: number, by: number) => (by ? money(n / by) : "—");

/** Doanh thu, lợi nhuận, hoa hồng và số trung bình theo kỳ — bộ số của dashboard cũ */
export function FiguresCard({ views, names, month, today, sp }: { views: FigureView[]; names: Map<User["id"], string>; month: string; today: string; sp: FigureParams }) {
  const span = pick<FigureSpan>(sp.k, FIGURE_SPANS, "m"), by = pick<FigureDate>(sp.by, FIGURE_DATES, "endDate");
  const sales = [...new Set(views.map((v) => v.booking.salesId))].filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const salesId = sales.some((x) => x.id === sp.s) ? sp.s : undefined;
  const est = num(sp.est, 100), cost = num(sp.cost, 1e12), com = sp.com !== "0";
  const p = figurePeriod(span, month, sp.from, sp.to);
  const of = (range: [string, string]) => tourFigures(views, { range, by, salesId, marginPct: est, monthlyCost: cost, deductCommission: com }, today);
  const f = of(p.range);
  // Theo ngày chốt, kỳ đang chạy mới có một phần nên không so với cả kỳ trước; kỳ tương lai cũng vậy
  const last = p.prev && p.range[0] <= today && (by !== "closedAt" || p.range[1] < today) ? of(p.prev.range) : undefined;
  const delta = (k: "revenue" | "gross") => last && <Delta cur={f[k]} prev={last[k]} label={p.prev!.label} />;
  const perMonth = f.months > 1;
  const list = listHref("/bookings", { per: `custom:${p.range.join(":")}`, pf: by, quick: "live", "f.salesId": salesId });
  const missing = f.noCost.n > 0 && <span className="text-amber-700">{f.noCost.n} booking chưa có chi phí{est !== null && `, tạm tính ${pct(est)}`}</span>;
  return (
    <Section
      title={`Doanh thu và lợi nhuận · ${p.label}`}
      info="Tính cả tour chưa đi và chưa gửi điều hành; không tính booking huỷ, giữ chỗ. Lọc sales theo sales chính. Lệch với Tài chính › Lãi tour ở doanh thu: bên đó cộng chênh tỷ giá, phí thanh toán, thu khác, phí huỷ và bỏ booking chưa gửi điều hành."
      bodyClassName="space-y-3"
    >
      <FiguresBar span={span} by={by} sales={sales} salesId={salesId ?? ""} range={p.range} est={est} cost={cost} com={com} />
      <MetricRow>
        <Metric label="Booking" value={<Link href={list} className="hover:underline">{f.bookings}</Link>} hint={f.upcoming > 0 && `${f.upcoming} chưa về`} />
        <Metric label="Số khách" value={f.pax} />
        <Metric label="Doanh thu" value={money(f.revenue)} hint={delta("revenue")} info="Tổng giá bán, booking USD quy đổi theo tỷ giá booking." className="max-sm:col-span-2 max-sm:border-l-0!" />
      </MetricRow>
      <MetricRow>
        <Metric label="Biên lợi nhuận" value={pct(f.marginPct)} hint={missing} info="Lợi nhuận gộp / doanh thu của các booking đã có chi phí. Nhập Biên ước tính thì booking chưa có chi phí được tính theo % đó." />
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
      {perMonth && (
        <MetricRow>
          <Metric label="Doanh thu / tháng" value={avg(f.revenue, f.months)} info={`Chia cho ${f.months} tháng có booking trong kỳ.`} />
          <Metric label="Lợi nhuận gộp / tháng" value={avg(f.gross, f.months)} />
          <Metric label="Lợi nhuận ròng / tháng" value={avg(f.net, f.months)} />
          <Metric label="Hoa hồng / tháng" value={avg(f.commission, f.months)} />
        </MetricRow>
      )}
    </Section>
  );
}
