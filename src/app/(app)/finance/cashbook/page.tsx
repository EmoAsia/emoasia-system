import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { MonthPicker } from "@/components/month-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { balanceAt, cashLines, cashbook, guideBalances } from "@/lib/domain/accounting";
import { fmtDate, fmtMonth } from "@/lib/domain/dates";
import { CASH_LINE_KIND_LABEL, FIN_ACCOUNT_KIND_LABEL } from "@/lib/domain/labels";
import { money, moneyShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ExportCsvButton } from "../../reports/commission/export-button";
import { lastDay, requireFinancePage } from "../guard";
import { DeleteEntryButton, FinEntryDialog, StatementDialog } from "../finance-client";

export const metadata = { title: "Sổ quỹ" };
export const dynamic = "force-dynamic";

const NONE = "none";

export default async function CashbookPage({ searchParams }: { searchParams: Promise<{ m?: string; a?: string }> }) {
  const { d, today, manage } = await requireFinancePage();
  const sp = await searchParams;
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : today.slice(0, 7);
  const from = `${month}-01`;
  const to = lastDay(month);
  const svcMap = new Map(d.services.map((s) => [s.id, s]));
  const bkMap = new Map(d.bookings.map((b) => [b.id, b]));
  const lines = cashLines({
    payments: d.payments,
    supplierPayments: d.supplierPayments,
    ledger: d.guideLedger,
    entries: d.finEntries,
    bookingCode: (id) => bkMap.get(id)?.code ?? "?",
    serviceBooking: (sid) => {
      const s = svcMap.get(sid);
      if (!s) return undefined;
      return { bookingId: s.bookingId, label: `${bkMap.get(s.bookingId)?.code ?? ""} · ${s.supplierName ?? s.description}` };
    },
    guideName: (id) => d.resources.find((r) => r.id === id)?.name ?? "?",
  });
  const accounts = d.finAccounts;
  const selected = sp.a === NONE ? null : accounts.find((a) => a.id === sp.a) ?? accounts.find((a) => a.active);
  const accId = selected ? selected.id : null;
  const book = cashbook(lines, accId, from, to);
  const unassigned = lines.filter((l) => !l.accountId).length;
  const asOf = to < today ? to : today;
  const balances = accounts.filter((a) => a.active || lines.some((l) => l.accountId === a.id)).map((a) => ({ a, bal: balanceAt(lines, a.id, asOf) }));
  const guidesHolding = guideBalances(d.guideLedger, d.payments).filter((g) => g.balance >= 1);
  const statements = d.finStatements.filter((s) => s.accountId === accId).sort((a, x) => (a.date < x.date ? 1 : -1)).slice(0, 6);
  const opts = accounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name }));
  const cats = d.finCategories.map((c) => ({ id: c.id, name: c.name, direction: c.direction, plGroup: c.plGroup, active: c.active }));
  const catName = new Map(d.finCategories.map((c) => [c.id, c.name]));
  const entryById = new Map(d.finEntries.map((e) => [e.id, e]));
  const kindLabel = (r: (typeof book.rows)[number]) => {
    const e = r.ref ? entryById.get(r.ref) : undefined;
    return e?.categoryId ? catName.get(e.categoryId) ?? CASH_LINE_KIND_LABEL[r.kind] : CASH_LINE_KIND_LABEL[r.kind];
  };
  const qs = (a: string) => `?m=${month}&a=${a}`;
  const csv: (string | number)[][] = [
    ["Ngày", "Loại", "Nội dung", "Thu", "Chi", "Tồn"],
    ["", "", "Số dư đầu kỳ", "", "", book.opening],
    ...book.rows.map((r) => [r.date, kindLabel(r), r.description, r.amount > 0 ? r.amount : "", r.amount < 0 ? -r.amount : "", r.balance]),
  ];

  return (
    <>
      <PageHeader
        title="Sổ quỹ"
        crumbs={[{ href: "/finance", label: "Tài chính" }]}
        actions={
          <>
            <MonthPicker value={month} current={today.slice(0, 7)} />
            <ExportCsvButton rows={csv} filename={`so-quy-${selected?.name ?? "chua-phan-quy"}-${month}.csv`} />
            {manage && <FinEntryDialog accounts={opts} categories={cats} today={today} defaultAccountId={selected?.id} />}
            {manage && <StatementDialog accounts={opts} today={today} defaultAccountId={selected?.id} />}
          </>
        }
      />
      <PageBody>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {balances.map(({ a, bal }) => (
            <Link key={a.id} href={qs(a.id)} className={cn("rounded-xl", a.id === accId && "ring-2 ring-primary")}>
              <StatCard label={`${a.name} · ${FIN_ACCOUNT_KIND_LABEL[a.kind]}`} value={moneyShort(bal)} hint={`Số dư tới ${fmtDate(asOf)}${a.ledgerCode ? ` · TK ${a.ledgerCode}` : ""}`} tone={bal < 0 ? "bad" : undefined} />
            </Link>
          ))}
          {unassigned > 0 && (
            <Link href={qs(NONE)} className={cn("rounded-xl", accId === null && "ring-2 ring-primary")}>
              <StatCard label="Chưa phân quỹ" value={unassigned} info="Dòng tiền dữ liệu cũ chưa gắn quỹ" tone="warn" />
            </Link>
          )}
          <StatCard label="Guide đang giữ tiền" value={moneyShort(guidesHolding.reduce((t, g) => t + g.balance, 0))} hint={`${guidesHolding.length} guide · tạm ứng + thu hộ chưa nộp`} tone={guidesHolding.length ? "warn" : undefined} />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{selected ? selected.name : "Chưa phân quỹ"} · {fmtMonth(month)}</CardTitle>
            <CardDescription>Đầu kỳ {money(book.opening)} · thu {money(book.inflow)} · chi {money(book.outflow)} · cuối kỳ <b className="text-foreground">{money(book.closing)}</b></CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader><TableRow><TableHead className="pl-6">Ngày</TableHead><TableHead>Loại</TableHead><TableHead>Nội dung</TableHead><TableHead className="text-right">Thu</TableHead><TableHead className="text-right">Chi</TableHead><TableHead className="pr-6 text-right">Tồn</TableHead></TableRow></TableHeader>
              <TableBody>
                <TableRow><TableCell className="pl-6" colSpan={5}>Số dư đầu kỳ</TableCell><TableCell className="pr-6 text-right tabular-nums">{money(book.opening)}</TableCell></TableRow>
                {book.rows.map((r, i) => {
                  const entry = r.ref && !r.bookingId ? entryById.get(r.ref) : undefined;
                  const flow = entry && (entry.kind === "OTHER_IN" || entry.kind === "OTHER_OUT" || entry.kind === "BANK_FEE");
                  return (
                    <TableRow key={`${r.ref}-${r.kind}-${i}`}>
                      <TableCell className="pl-6">{fmtDate(r.date)}</TableCell>
                      <TableCell className="text-xs">
                        {kindLabel(r)}
                        {flow && !entry.categoryId && <span className="ml-1 text-amber-700">· chưa phân loại</span>}
                      </TableCell>
                      <TableCell>
                        {r.bookingId ? <Link href={`/bookings/${r.bookingId}/settlement`} className="hover:underline">{r.description}</Link> : r.description}
                        {entry && (entry.counterparty || entry.docNo || (entry.allocateMonths ?? 1) > 1 || entry.periodMonth) && (
                          <div className="text-xs text-muted-foreground">
                            {[entry.counterparty, entry.docNo && `CT ${entry.docNo}`, entry.periodMonth && `hạch toán ${fmtMonth(entry.periodMonth)}`, (entry.allocateMonths ?? 1) > 1 && `phân bổ ${entry.allocateMonths} tháng`].filter(Boolean).join(" · ")}
                            {entry.receiptUrl && <> · <a href={entry.receiptUrl} target="_blank" rel="noreferrer" className="underline">chứng từ</a></>}
                          </div>
                        )}
                        {entry?.payrollId ? (
                          <Link href={`/hr/payroll/${entry.payrollId}`} className="ml-2 text-xs text-muted-foreground underline">từ bảng lương</Link>
                        ) : (
                          <>
                            {entry && manage && flow && <FinEntryDialog accounts={opts} categories={cats} today={today} entry={entry} />}
                            {entry && manage && <DeleteEntryButton id={entry.id} />}
                          </>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-700">{r.amount > 0 ? money(r.amount) : ""}</TableCell>
                      <TableCell className="text-right tabular-nums text-rose-700">{r.amount < 0 ? money(-r.amount) : ""}</TableCell>
                      <TableCell className="pr-6 text-right tabular-nums">{money(r.balance)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="pl-6" colSpan={3}>Cộng phát sinh</TableCell>
                  <TableCell className="text-right tabular-nums">{money(book.inflow)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(book.outflow)}</TableCell>
                  <TableCell className="pr-6 text-right tabular-nums">{money(book.closing)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </CardContent>
        </Card>

        {selected && (
          <Card>
            <CardHeader>
              <CardTitle>Đối chiếu sao kê / kiểm quỹ<InfoTip>Số dư thực tế so với số dư trên sổ cùng ngày</InfoTip></CardTitle>
              {manage && <CardAction><StatementDialog accounts={opts} today={today} defaultAccountId={selected.id} /></CardAction>}
            </CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader><TableRow><TableHead className="pl-6">Ngày</TableHead><TableHead className="text-right">Sao kê</TableHead><TableHead className="text-right">Trên sổ</TableHead><TableHead className="text-right">Chênh lệch</TableHead><TableHead className="pr-6">Ghi chú</TableHead></TableRow></TableHeader>
                <TableBody>
                  {statements.length === 0 && <TableRow><TableCell colSpan={5} className="pl-6 text-muted-foreground">Chưa nhập số dư sao kê</TableCell></TableRow>}
                  {statements.map((s) => {
                    const onBook = balanceAt(lines, selected.id, s.date);
                    const diff = s.balance - onBook;
                    return (
                      <TableRow key={s.id}>
                        <TableCell className="pl-6">{fmtDate(s.date)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(s.balance)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(onBook)}</TableCell>
                        <TableCell className={cn("text-right tabular-nums", Math.abs(diff) >= 1 ? "font-medium text-rose-600" : "text-emerald-700")}>{Math.abs(diff) >= 1 ? money(diff) : "Khớp"}</TableCell>
                        <TableCell className="pr-6 text-xs text-muted-foreground">{s.note}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </PageBody>
    </>
  );
}
