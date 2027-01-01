/**
 * Bộ component tinh gọn (docs/UI-REDESIGN.md, GĐ1): Metric / MetricRow, Pill, Section, Seg,
 * FilterChips, TaskRow, SelectionBar. Component cũ (StatCard, SumCard, ToneBadge…) dùng chung kiểu ở đây.
 */
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { cn } from "@/lib/utils";

/* ───────── Pill: trạng thái duy nhất (chấm + chữ trên nền nhạt) ───────── */
export type PillTone = "gray" | "blue" | "amber" | "green" | "red" | "violet";
export const PILL_TONE: Record<PillTone, string> = {
  gray: "bg-muted text-muted-foreground",
  blue: "bg-sky-50 text-sky-700",
  amber: "bg-amber-50 text-amber-700",
  green: "bg-emerald-50 text-emerald-700",
  red: "bg-rose-50 text-rose-700",
  violet: "bg-violet-50 text-violet-700",
};
export const pillCls = (t: PillTone) =>
  cn("inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap before:size-1.5 before:shrink-0 before:rounded-full before:bg-current", PILL_TONE[t]);

export function Pill({ tone = "gray", children, className, title }: { tone?: PillTone; children: React.ReactNode; className?: string; title?: string }) {
  return <span title={title} className={cn(pillCls(tone), className)}>{children}</span>;
}

/* ───────── Metric: số + nhãn + dòng phụ (+ thanh tiến độ) ───────── */
export type MetricTone = "warn" | "bad" | "good";
export const metricToneCls = (t?: MetricTone) => cn(t === "warn" && "text-amber-700", t === "bad" && "text-rose-700", t === "good" && "text-emerald-700");

export function Meter({ parts, className }: { parts: { value: number; className: string }[]; className?: string }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0) || 1;
  return (
    <div className={cn("mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-muted", className)}>
      {parts.map((p, i) => <i key={i} className={cn("block h-full", p.className)} style={{ width: `${(Math.max(0, p.value) / total) * 100}%` }} />)}
    </div>
  );
}

export function Metric({
  label, value, unit, hint, info, tone, href, active, onClick, children, className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  unit?: React.ReactNode;
  hint?: React.ReactNode;
  info?: React.ReactNode;
  tone?: MetricTone;
  href?: string;
  active?: boolean;
  onClick?: () => void;
  children?: React.ReactNode;
  className?: string;
}) {
  const body = (
    <>
      <div className={cn("flex items-center gap-1 text-xs text-muted-foreground", info && "pr-6")}>{label}</div>
      <div className={cn("truncate text-xl font-semibold tracking-tight tabular-nums", metricToneCls(tone))}>
        {value}{unit && <small className="ml-1 text-xs font-medium text-muted-foreground">{unit}</small>}
      </div>
      {hint && <div className="text-xs text-muted-foreground sm:truncate">{hint}</div>}
      {children}
    </>
  );
  const cls = cn("relative min-w-0 px-4 py-3 text-left", (href || onClick) && "transition-colors hover:bg-muted/50", active && "shadow-[inset_0_-2px_0_var(--primary)]", className);
  const tip = info && <span className="absolute top-2.5 right-3 z-10"><InfoTip>{info}</InfoTip></span>;
  if (href) return <div className={cls}><Link href={href} className="after:absolute after:inset-0">{body}</Link>{tip}</div>;
  if (onClick) return <div className="relative min-w-0"><button type="button" aria-pressed={active} onClick={onClick} className={cn(cls, "w-full")}>{body}</button>{tip}</div>;
  return <div className={cls}>{body}{tip}</div>;
}

/** Hàng ô số dính liền, chia vạch (thay lưới StatCard / SumGrid) */
export function MetricRow({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 overflow-hidden rounded-xl border bg-card sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] [&>*]:border-border [&>*]:max-sm:border-t [&>*:nth-child(-n+2)]:max-sm:border-t-0 [&>*:nth-child(even)]:max-sm:border-l sm:[&>*+*]:border-l", className)}>
      {children}
    </div>
  );
}

/* ───────── Section: tiêu đề phẳng + đếm + 1 thao tác (thay Card cho khối nội dung) ───────── */
export function Section({
  title, count, info, action, children, className, bodyClassName, box,
}: {
  title: React.ReactNode;
  count?: React.ReactNode;
  info?: React.ReactNode;
  action?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Nội dung là chữ / danh sách thông tin (không phải ListBox, bảng, MetricRow): bọc khung nền trắng, không để chữ nằm thẳng trên nền trang */
  box?: boolean;
}) {
  return (
    <section className={cn("min-w-0", box && "flex flex-col", className)}>
      <div className="mb-2.5 flex min-h-8 flex-wrap items-center gap-x-2">
        <h3 className="text-[15px] font-semibold">{title}</h3>
        {count != null && <span className="text-sm text-muted-foreground tabular-nums">{count}</span>}
        {info && <InfoTip>{info}</InfoTip>}
        {action && <div className="ml-auto flex flex-wrap items-center gap-2">{action}</div>}
      </div>
      {children && <div className={cn(box && "flex-1 rounded-xl border bg-card p-4", bodyClassName)}>{children}</div>}
    </section>
  );
}

/** Đầu trang chi tiết (tên · trạng thái · thông tin · thao tác), dải thông tin 1 dòng: nền trắng */
export const HEAD_BOX = "rounded-xl border bg-card px-4 py-3.5 sm:px-5";
export const LINE_BOX = "rounded-xl border bg-card px-4 py-2.5";

/** Khung danh sách / bảng có viền */
export function ListBox({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("overflow-hidden rounded-xl border bg-card", className)}>{children}</div>;
}

/* ───────── Seg: nút chọn liền khối (lọc trong danh sách) ───────── */
export function Seg<T extends string>({ value, options, onChange, label, className }: {
  value: T;
  options: readonly { id: T; label: React.ReactNode }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("inline-flex rounded-lg bg-muted p-0.5", className)}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className={cn("rounded-md px-3 py-1 text-sm font-medium whitespace-nowrap transition-colors", value === o.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ───────── FilterChips: chip có số, đỏ khi quá hạn ───────── */
export type Chip<T extends string> = { id: T; label: React.ReactNode; count?: number; urgent?: boolean };
export const chipCls = (on: boolean, urgent?: boolean) =>
  cn(
    "inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors [&>b]:font-semibold [&>b]:tabular-nums",
    on ? "border-primary bg-primary text-primary-foreground [&>b]:text-gold" : "bg-card hover:bg-muted",
    !on && urgent && "[&>b]:text-rose-700",
  );

export function FilterChips<T extends string>({ chips, value, onChange, label, className }: {
  chips: readonly Chip<T>[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap gap-1.5", className)}>
      {chips.map((c) => (
        <button key={c.id} type="button" aria-pressed={value === c.id} onClick={() => onChange(c.id)} className={chipCls(value === c.id, c.urgent)}>
          {c.label}{c.count != null && <b>{c.count}</b>}
        </button>
      ))}
    </div>
  );
}

/* ───────── TaskRow: loại · ai · chi tiết · hạn · nút làm luôn ───────── */
export function TaskRow({ kind, kindTone, who, sub, detail, due, dueTone, href, action, className }: {
  kind: React.ReactNode;
  kindTone?: "red" | "amber" | "muted";
  who: React.ReactNode;
  sub?: React.ReactNode;
  detail?: React.ReactNode;
  due?: React.ReactNode;
  dueTone?: "red" | "amber" | "gray";
  href?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  const inner = (
    <>
      <span className={cn("text-xs md:text-sm", kindTone === "red" ? "font-medium text-rose-700" : kindTone === "amber" ? "text-amber-700" : "text-muted-foreground")}>{kind}</span>
      <span className="min-w-0 max-md:order-3 max-md:col-span-2"><span className="block truncate font-medium">{who}</span>{sub && <span className="block truncate font-mono text-xs text-muted-foreground">{sub}</span>}</span>
      <span className="min-w-0 text-sm text-muted-foreground max-md:order-4 max-md:col-span-2"><span className="line-clamp-2">{detail}</span></span>
      <span className={cn("text-right text-xs whitespace-nowrap md:text-sm", dueTone === "red" ? "text-rose-700" : dueTone === "amber" ? "text-amber-700" : "text-muted-foreground")}>{due}</span>
    </>
  );
  const grid = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2.5 md:grid-cols-[8rem_minmax(0,11rem)_minmax(0,1fr)_10.5rem]";
  return (
    <div className={cn("border-t first:border-t-0 transition-colors hover:bg-muted/40 md:flex md:items-center", className)}>
      {href ? <Link href={href} className={cn(grid, "md:min-w-0 md:flex-1")}>{inner}</Link> : <div className={cn(grid, "md:min-w-0 md:flex-1")}>{inner}</div>}
      {action !== undefined && <div className="px-4 pb-2.5 empty:hidden md:w-32 md:shrink-0 md:p-0 md:pr-3 md:empty:block">{action}</div>}
    </div>
  );
}

/* ───────── SelectionBar: thanh nổi đáy khi chọn nhiều dòng ───────── */
export function SelectionBar({ count, summary, children, onClear, className }: {
  count: number;
  summary?: React.ReactNode;
  children: React.ReactNode;
  onClear?: () => void;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <div role="region" aria-label="Đã chọn" className={cn("sticky bottom-4 z-20 mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-inverse py-2.5 pr-3 pl-4 text-sm text-inverse-foreground shadow-[0_12px_30px_-10px_rgb(0_0_0/0.45)]", className)}>
      <span className="font-medium">Đã chọn {count}</span>
      {summary && <span className="text-inverse-muted">{summary}</span>}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {onClear && <button type="button" onClick={onClear} className="rounded-md px-2 py-1 text-inverse-muted hover:text-white">Bỏ chọn</button>}
        {children}
      </div>
    </div>
  );
}
