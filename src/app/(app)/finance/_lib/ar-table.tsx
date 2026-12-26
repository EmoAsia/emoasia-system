import Link from "next/link";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AGING_BUCKETS, AGING_LABEL, type AgingBucket, type Receivable } from "@/lib/domain/cashflow";
import { fmtDate } from "@/lib/domain/dates";
import type { Booking, User } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { bookingUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";

const BUCKET_TONE: Record<AgingBucket, "gray" | "amber" | "red"> = { CURRENT: "gray", D1_30: "amber", D31_60: "red", D60P: "red" };

export interface ArRow {
  id: string;
  xs: Receivable[];
  total: number;
  worst: number;
}

/** Gom các đợt khách còn phải trả theo booking, quá hạn lâu nhất lên đầu */
export function arRowsOf(ar: Receivable[]): { rows: ArRow[]; byBucket: Map<AgingBucket, number>; total: number } {
  const byBucket = new Map<AgingBucket, number>(AGING_BUCKETS.map((k) => [k, 0]));
  for (const x of ar) byBucket.set(x.bucket, byBucket.get(x.bucket)! + x.amount);
  const by = new Map<string, Receivable[]>();
  for (const x of ar) by.set(x.bookingId, [...(by.get(x.bookingId) ?? []), x]);
  const rows = [...by]
    .map(([id, xs]) => ({ id, xs, total: xs.reduce((t, x) => t + x.amount, 0), worst: Math.max(...xs.map((x) => x.daysOverdue)) }))
    .sort((a, b) => b.worst - a.worst || b.total - a.total);
  return { rows, byBucket, total: ar.reduce((t, x) => t + x.amount, 0) };
}

/** Vài năm dữ liệu là vài trăm dòng: hiện trước phần cần đòi */
const AR_SHOWN = 50;

/** Bảng công nợ phải thu (tuổi nợ theo booking) */
export function ArTable({ rows, byBucket, total, users, bookings, moreHref }: { /** Có thì chỉ hiện các booking quá hạn lâu nhất, phần còn lại mở bằng link này */ moreHref?: string; rows: ArRow[]; byBucket: Map<AgingBucket, number>; total: number; users: Map<string, User>; bookings: Map<string, Booking> }) {
  const shown = moreHref ? rows.slice(0, AR_SHOWN) : rows, rest = rows.slice(shown.length);
  return (
    <>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
              {AGING_BUCKETS.map((k) => (
                <div key={k} className="rounded-lg border bg-card p-3">
                  <div className="text-xs text-muted-foreground">{AGING_LABEL[k]}</div>
                  <div className={cn("text-lg font-semibold tabular-nums", k !== "CURRENT" && byBucket.get(k)! > 0 && "text-rose-700")}>{money(byBucket.get(k))}</div>
                  <div className="mt-1 h-1.5 rounded bg-muted"><div className={cn("h-full rounded", k === "CURRENT" ? "bg-muted-foreground/40" : "bg-rose-500")} style={{ width: `${total ? (byBucket.get(k)! / total) * 100 : 0}%` }} /></div>
                </div>
              ))}
            </div>
            <Card className="py-0">
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Booking</TableHead>
                      <TableHead className="hidden sm:table-cell">Sales</TableHead>
                      <TableHead className="hidden sm:table-cell">Các đợt còn thu</TableHead>
                      <TableHead className="text-right">Còn phải thu</TableHead>
                      <TableHead className="pr-4 text-right">Tuổi nợ</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((r) => {
                      const b = bookings.get(r.id)!;
                      const worst = r.xs.find((x) => x.daysOverdue === r.worst)!;
                      return (
                        <TableRow key={r.id}>
                          <TableCell className="pl-4 whitespace-normal">
                            <Link href={bookingUrl({ id: r.id })} className="font-medium hover:underline">{b.customerName}</Link>
                            <div className="font-mono text-xs text-muted-foreground">{b.bookingNo} · đến {fmtDate(b.startDate)}</div>
                          </TableCell>
                          <TableCell className="hidden sm:table-cell">{users.get(b.salesId)?.name}</TableCell>
                          <TableCell className="hidden text-xs sm:table-cell">
                            {r.xs.map((x) => (
                              <div key={x.label + x.dueDate}>{x.label}: {money(x.amount)} · hạn {fmtDate(x.dueDate)}{x.waiting && <span className="text-amber-700"> · chờ xác nhận tiền về</span>}</div>
                            ))}
                          </TableCell>
                          <TableCell className="text-right font-medium tabular-nums">{money(r.total)}</TableCell>
                          <TableCell className="pr-4 text-right">
                            <ToneBadge t={BUCKET_TONE[worst.bucket]}>{r.worst > 0 ? `${r.worst} ngày` : "Chưa đến hạn"}</ToneBadge>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {rest.length > 0 && <TableRow><TableCell colSpan={5} className="pl-4"><Link href={moreHref!} scroll={false} className="font-medium text-primary hover:underline">Xem thêm {rest.length} booking</Link> <span className="text-muted-foreground tabular-nums">· {money(rest.reduce((t, r) => t + r.total, 0))}</span></TableCell></TableRow>}
                    {rows.length === 0 && <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">Không có công nợ</TableCell></TableRow>}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell className="pl-4">Tổng</TableCell>
                      <TableCell colSpan={2} className="hidden sm:table-cell" />
                      <TableCell className="text-right tabular-nums">{money(total)}</TableCell>
                      <TableCell />
                    </TableRow>
                  </TableFooter>
                </Table>
              </CardContent>
            </Card>
    </>
  );
}
