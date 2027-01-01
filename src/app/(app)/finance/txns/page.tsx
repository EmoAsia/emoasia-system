import Link from "next/link";
import { Download } from "lucide-react";
import { FinanceNav } from "../_lib/finance-nav";
import { financePage } from "../_lib/context";
import { EditTxnDialog, LedgerBulk, LedgerTick, SetFundSelect, TxnDialog, VoidTxnButton } from "../_lib/finance-client";
import { suggestFund } from "@/components/fund-select";
import { fundOptionsOf } from "@/lib/data/funds";
import { InfoTip } from "@/components/info-tip";
import { NativeSelect } from "@/components/form-field";
import { LINE_BOX, ListBox } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fundFixed } from "@/lib/data/fin-txn";
import { fundBook, isCompanyTxn, ledgerView, noFund, parseLedgerFilter, type LedgerView } from "@/lib/data/finance-ledger";
import { prepaidFunds } from "@/lib/data/funds";
import { addDays, fmtDate, fmtMonth } from "@/lib/domain/dates";
import { monthEnd } from "@/lib/domain/finance/reports";
import { fundBalances, isPrepaid, type FundRow } from "@/lib/domain/finance/txn";
import { TXN_KINDS } from "@/lib/domain/finance/types";
import { FIN_ACCOUNT_KIND_LABEL, TXN_KIND_LABEL } from "@/lib/domain/labels";
import { money, moneyCur } from "@/lib/format";
import { showNum } from "@/lib/num-text";
import { canVoidTxn } from "@/lib/rbac";
import { cn } from "@/lib/utils";

export const metadata = { title: "Sổ thu chi · Tài chính" };
export const dynamic = "force-dynamic";

/** Mọi tháng: chỉ vẽ chừng này dòng gần nhất, tổng vẫn tính đủ */
const SHOWN = 300;

export default async function TxnsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, d, tabs, today } = await financePage("txns");
  const f = parseLedgerFilter(await searchParams, today.slice(0, 7));
  const rows = ledgerView(d, f);
  const book = fundBook(d, f, rows);
  const balances = fundBalances(d.finAccounts.filter((a) => !isPrepaid(a) && (a.active || d.finTxns.some((t) => t.accountId === a.id))), d.finTxns, d.settings.usdRate);
  const prepaidTotal = [...prepaidFunds(d).values()].reduce((t, p) => t + p.balance, 0);
  const vndTotal = balances.filter((b) => b.account.currency === "VND").reduce((t, b) => t + b.balance, 0);
  const usdTotal = balances.filter((b) => b.account.currency === "USD").reduce((t, b) => t + b.balance, 0);
  const inSum = rows.filter((r) => !r.voided && !r.awaiting && r.signed > 0).reduce((t, r) => t + r.amount, 0);
  const outSum = rows.filter((r) => !r.voided && !r.awaiting && r.signed < 0).reduce((t, r) => t + r.amount, 0);
  const missing = d.finTxns.filter((t) => noFund(t) && (f.month === "all" || t.date.startsWith(f.month))).length;
  const holders = [...new Set([...(d.settings.fundHolders ?? []), ...d.finAccounts.map((a) => a.holder).filter((h): h is string => !!h)])];
  const form = { funds: fundOptionsOf(d, user) ?? [], categories: d.finCategories.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name, direction: c.direction })), methods: d.settings.paymentMethods };

  // Lọc 1 quỹ = sổ quỹ (cũ → mới, có số dư); còn lại mới nhất trước
  const list: (LedgerView | FundRow<LedgerView>)[] = book ? book.rows.slice(-SHOWN) : rows.slice(0, SHOWN);
  const hidden = rows.length - list.length;
  const cur = book?.account.currency ?? "VND", n = (v: number) => showNum(v, cur), first = book?.rows[book.rows.length - list.length];
  const mode = f.accountId === "none" ? "fund" as const : f.noInvoice ? "invoice" as const : undefined;
  const tickable = (r: LedgerView) => (mode === "fund" ? r.txns.filter(noFund) : mode === "invoice" ? r.txns.filter((t) => isCompanyTxn(t) && !t.hasInvoice && !t.voidedAt) : []).map((t) => t.id);
  const feeOf = new Set(d.finTxns.map((t) => t.id));

  const cells = (r: LedgerView | FundRow<LedgerView>) => {
    const t = r.txns.find((x) => !x.voidedAt) ?? r.txns[0], label = `${r.kindLabel} ${money(r.amount)}đ`, off = r.voided || r.awaiting;
    const follows = isCompanyTxn(t) && !!t.batchId && feeOf.has(t.batchId);
    const delta = "delta" in r ? r.delta : 0;
    // Theo quỹ đang xem: chuyển quỹ vào / ra đúng chiều, theo tiền tệ quỹ. Khoản không tính vào thu / chi để chữ xám
    const signed = book ? delta : off ? 0 : r.signed, inn = Math.max(0, signed), out = Math.max(0, -signed), muted = signed ? 0 : r.amount;
    return {
      inn, out, muted, /** Số xám nằm đúng phía sẽ vào khi được tính */ mutedIn: r.kind === "TRANSFER" ? r.toAccountId === f.accountId : r.signed > 0,
      early: !!book?.account.openingDate && r.date < book.account.openingDate,
      tick: <LedgerTick ids={tickable(r)} label={`Chọn ${label}`} />,
      bookings: (
        <>
          {r.bookings.slice(0, 3).map((b) => <div key={b.id}><Link href={`/bookings/${b.id}/${r.kind.startsWith("CUSTOMER") ? "payments" : "costs"}`} className="font-mono hover:underline" title={b.code}>{b.no}</Link> <span className="text-muted-foreground">{b.customer}</span></div>)}
          {r.bookings.length > 3 && <div className="text-muted-foreground">+{r.bookings.length - 3} booking</div>}
        </>
      ),
      content: (
        <>
          {book && r.kind === "TRANSFER" && <>{r.fund}{r.content && " · "}</>}
          {r.parts.length > 0 ? (
            <details>
              <summary className="cursor-pointer">{r.content}</summary>
              <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                {r.parts.map((p) => <li key={p.id} className="flex justify-between gap-3"><span><span className="font-mono">{p.bookingNo}</span> {p.customer} · {p.text}</span><span className="tabular-nums">{money(p.amount)}</span></li>)}
              </ul>
            </details>
          ) : r.content}
          {t.attachment && <> <a href={t.attachment} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">Chứng từ</a></>}
          {r.by && <span className="text-xs text-muted-foreground"> · {r.by}</span>}
        </>
      ),
      fund: r.fund || (r.txns.some(noFund) ? <SetFundSelect ids={r.txns.map((x) => x.id)} funds={form.funds} currency={t.currency} suggested={suggestFund(form.funds, t.method, t.currency)?.id} label={label} /> : <span className="text-muted-foreground">—</span>),
      actions: !r.voided && !t.payrollId && (
        <>
          {!r.awaiting && (
            <EditTxnDialog
              t={{ id: t.id, kind: t.kind, date: t.date, currency: t.currency, accountId: t.accountId, categoryId: t.categoryId, method: t.method, ref: t.ref, counterparty: t.counterparty, note: t.note, recognizedMonth: t.recognizedMonth, hasInvoice: t.hasInvoice, attachment: t.attachment }}
              label={label} count={r.batchId ? r.txns.length : 1} fund={!follows && !fundFixed(t, d.finAccounts)} dated={!follows} funds={form.funds} categories={form.categories} methods={form.methods} today={today}
            />
          )}
          {r.txns.every((x) => canVoidTxn(user, x)) && <VoidTxnButton id={r.batchId ? undefined : t.id} batchId={r.batchId} label={label} />}
        </>
      ),
    };
  };
  const gray = (v: number) => <span className="text-muted-foreground">{book?.account.currency === "USD" ? moneyCur(v, "VND") : money(v)}</span>;
  const openText = book && (f.month !== "all" && (!book.account.openingDate || book.account.openingDate < `${f.month}-01`) ? `Đầu kỳ, hết ${fmtDate(addDays(`${f.month}-01`, -1))}` : `Đầu kỳ${book.account.openingDate ? ` ${fmtDate(book.account.openingDate)}` : ""}`);
  const cols = (mode ? 1 : 0) + 4 + (book ? 0 : 1);
  const qs = new URLSearchParams(Object.entries({ m: f.month, acc: f.accountId ?? "", holder: f.holder ?? "", kind: f.kind ?? "", q: f.q ?? "", voided: f.voided ? "1" : "", inv: f.noInvoice ? "missing" : "" }).filter(([, v]) => v));
  const months = Array.from({ length: 18 }, (_, i) => {
    const [y, m] = today.slice(0, 7).split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
  });

  return (
    <>
      <PageHeader
        title="Tài chính"
        info="Mọi khoản tiền đi qua một sổ: tiền khách, trả NCC (lô trả gộp hiện 1 dòng), NCC hoàn, chi công ty, chuyển quỹ, tạm ứng guide. Bấm một quỹ để xem sổ quỹ có số dư từng dòng, đối với sao kê. Ghi sai ngày, quỹ, danh mục thì sửa; sai số tiền thì huỷ rồi ghi lại (tick Hiện đã huỷ để xem)."
        actions={
          <>
            <Button asChild variant="outline" size="sm"><a href={`/api/finance/txns?${qs}`}><Download /> Excel</a></Button>
            <TxnDialog />
          </>
        }
      />
      <PageBody>
        <FinanceNav tabs={tabs} active="txns" />

        <section aria-label="Số dư quỹ" className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
          {balances.map((b) => (
            <Link key={b.account.id} href={`/finance/txns?m=all&acc=${b.account.id}`} className={cn("rounded-lg border bg-card p-3 hover:bg-muted/40", f.accountId === b.account.id && "border-primary")}>
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{FIN_ACCOUNT_KIND_LABEL[b.account.kind]}{b.account.holder && <> · {b.account.holder}</>}</span>
                {!b.account.active && <span>ngưng dùng</span>}
              </div>
              <div className="font-medium">{b.account.name}</div>
              <div className={cn("text-lg font-semibold tabular-nums", b.balance < 0 && "text-rose-700")}>{moneyCur(b.balance, b.account.currency)}</div>
              <div className="text-xs text-muted-foreground max-sm:hidden">Đầu kỳ {showNum(b.opening, b.account.currency)}{b.account.openingDate && <> ngày {fmtDate(b.account.openingDate)}</>} · thu {showNum(b.inflow, b.account.currency)} · chi {showNum(b.outflow, b.account.currency)}</div>
            </Link>
          ))}
          {balances.length === 0 && <p className={cn(LINE_BOX, "col-span-full text-sm text-muted-foreground")}>Chưa có quỹ — Quản lý thêm quỹ và số dư đầu kỳ ở tab Quỹ & danh mục.</p>}
          {balances.length > 1 && (
            <div className="rounded-lg border bg-card p-3">
              <div className="text-xs text-muted-foreground">Tổng các quỹ</div>
              <div className="text-lg font-semibold tabular-nums">{money(vndTotal)}đ</div>
              {usdTotal !== 0 && <div className="text-sm font-medium tabular-nums">+ {moneyCur(usdTotal, "USD")}</div>}
              {prepaidTotal > 0.5 && <div className="text-xs text-muted-foreground tabular-nums">Trả trước ở NCC {money(prepaidTotal)}đ, không cộng vào đây</div>}
            </div>
          )}
        </section>

        <form key={qs.toString()} method="get" className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-4 print:hidden" aria-label="Lọc sổ thu chi">
          <label className="grid gap-1 text-xs text-muted-foreground">Tháng
            <NativeSelect name="m" defaultValue={f.month} className="h-8 w-36">
              <option value="all">Mọi tháng</option>
              {months.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">Quỹ
            <NativeSelect name="acc" defaultValue={f.accountId ?? ""} className="h-8 w-44">
              <option value="">Mọi quỹ</option>
              <option value="none">Chưa ghi quỹ</option>
              {d.finAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </NativeSelect>
          </label>
          {holders.length > 0 && (
            <label className="grid gap-1 text-xs text-muted-foreground">Người giữ
              <NativeSelect name="holder" defaultValue={f.holder ?? ""} className="h-8 w-36">
                <option value="">Mọi người</option>
                {holders.map((h) => <option key={h} value={h}>{h}</option>)}
              </NativeSelect>
            </label>
          )}
          <label className="grid gap-1 text-xs text-muted-foreground">Loại
            <NativeSelect name="kind" defaultValue={f.kind ?? ""} className="h-8 w-40">
              <option value="">Mọi loại</option>
              {TXN_KINDS.map((k) => <option key={k} value={k}>{TXN_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">Tìm
            <Input name="q" defaultValue={f.q} className="h-8 w-48" placeholder="Số booking, khách, số tiền…" />
          </label>
          <label className="flex h-8 items-center gap-1.5 text-sm"><input type="checkbox" name="inv" value="missing" defaultChecked={f.noInvoice} /> Chưa có hoá đơn</label>
          <label className="flex h-8 items-center gap-1.5 text-sm"><input type="checkbox" name="voided" value="1" defaultChecked={f.voided} /> Hiện đã huỷ</label>
          <Button size="sm" variant="secondary" type="submit">Lọc</Button>
        </form>

        {missing > 0 && f.accountId !== "none" && <p className={cn(LINE_BOX, "text-sm text-amber-700")}>{missing} giao dịch chưa ghi quỹ, không tính vào số dư quỹ nào. <Link href={`/finance/txns?m=${f.month}&acc=none`} className="font-medium underline">Xem và ghi quỹ</Link></p>}

        <LedgerBulk mode={mode} ids={list.flatMap(tickable)} funds={form.funds}>
          {/* Điện thoại: mỗi giao dịch một thẻ */}
          <ListBox className="divide-y sm:hidden">
            {book && <div className="flex justify-between gap-3 px-3 py-2 text-sm text-muted-foreground"><span>{openText}</span><span className="tabular-nums">{moneyCur(first ? first.balance - first.delta : book.opening, cur)}</span></div>}
            {list.map((r) => {
              const c = cells(r);
              return (
                <div key={r.key} className={cn("space-y-1 px-3 py-2 text-sm", r.voided && "text-muted-foreground line-through decoration-muted-foreground/50")}>
                  <div className="flex items-center gap-2">
                    {c.tick}
                    <span className="min-w-0 flex-1">{fmtDate(r.date)} · {r.kindLabel}</span>
                    <span className={cn("font-medium whitespace-nowrap tabular-nums", c.inn ? "text-emerald-700" : c.out ? "text-rose-700" : "font-normal text-muted-foreground")}>{c.inn ? "+" : c.out ? "−" : ""}{moneyCur(c.inn || c.out || c.muted, c.muted ? "VND" : cur)}</span>
                  </div>
                  {r.bookings.length > 0 && <div className="text-xs">{c.bookings}</div>}
                  <div className="flex items-end gap-2">
                    <div className="min-w-0 flex-1 text-xs break-words">{c.content}{!book && <div className="text-muted-foreground">{c.fund}</div>}{book && "balance" in r && <div className="text-muted-foreground tabular-nums">Số dư {moneyCur(r.balance, cur)}</div>}</div>
                    <div className="flex shrink-0">{c.actions}</div>
                  </div>
                </div>
              );
            })}
            {list.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Không có giao dịch</p>}
            <div className="flex flex-wrap justify-between gap-x-3 px-3 py-2 text-sm font-medium tabular-nums">
              {book ? <><span>Thu {moneyCur(book.inflow, cur)} · Chi {moneyCur(book.outflow, cur)}</span><span>Cuối kỳ {moneyCur(book.closing, cur)}</span></> : <><span>Thu {money(inSum)}đ</span><span>Chi {money(outSum)}đ</span></>}
            </div>
          </ListBox>

          <Card className="hidden py-0 sm:block">
            <CardContent className="overflow-x-auto px-0">
              <Table className="min-w-[56rem]">
                <TableHeader>
                  <TableRow>
                    {mode && <TableHead className="w-8 pl-4"><span className="sr-only">Chọn</span></TableHead>}
                    <TableHead className="pl-4">Ngày</TableHead>
                    <TableHead>Loại</TableHead>
                    <TableHead>Booking</TableHead>
                    <TableHead className="w-[34%]">Nội dung</TableHead>
                    {!book && <TableHead>Quỹ</TableHead>}
                    <TableHead className="text-right">Thu{cur === "USD" && " (USD)"}</TableHead>
                    <TableHead className="text-right">Chi{cur === "USD" && " (USD)"}</TableHead>
                    {book && <TableHead className="text-right">Số dư</TableHead>}
                    <TableHead className="pr-4"><span className="sr-only">Thao tác</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {book && <TableRow className="text-muted-foreground hover:bg-transparent"><TableCell colSpan={cols + 2} className="pl-4">{hidden > 0 ? `${hidden} dòng cũ hơn đã gộp vào số dư này` : openText}</TableCell><TableCell className="text-right font-medium tabular-nums">{n(first ? first.balance - first.delta : book.opening)}</TableCell><TableCell /></TableRow>}
                  {list.map((r) => {
                    const c = cells(r);
                    return (
                      <TableRow key={r.key} className={cn(r.voided && "text-muted-foreground line-through decoration-muted-foreground/50", c.early && "text-muted-foreground")}>
                        {mode && <TableCell className="pl-4">{c.tick}</TableCell>}
                        <TableCell className="pl-4">{fmtDate(r.date)}{c.early && <div className="text-xs">trước ngày mở quỹ</div>}</TableCell>
                        <TableCell>{r.kindLabel}</TableCell>
                        <TableCell className="min-w-36 text-xs whitespace-normal">{c.bookings}</TableCell>
                        <TableCell className="text-sm break-words whitespace-normal">{c.content}</TableCell>
                        {!book && <TableCell className="text-xs whitespace-normal">{c.fund}</TableCell>}
                        <TableCell className="text-right tabular-nums text-emerald-700 dark:text-emerald-400">{c.inn ? n(c.inn) : c.muted && c.mutedIn ? gray(c.muted) : ""}</TableCell>
                        <TableCell className="text-right tabular-nums text-rose-700 dark:text-rose-400">{c.out ? n(c.out) : c.muted && !c.mutedIn ? gray(c.muted) : ""}</TableCell>
                        {book && <TableCell className="text-right tabular-nums">{"balance" in r && n(r.balance)}</TableCell>}
                        <TableCell className="pr-4 text-right">{c.actions}</TableCell>
                      </TableRow>
                    );
                  })}
                  {rows.length === 0 && <TableRow><TableCell colSpan={cols + 3 + (book ? 1 : 0)} className="py-8 text-center text-muted-foreground">Không có giao dịch</TableCell></TableRow>}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={cols} className="pl-4 whitespace-normal">
                      {book ? <>Cuối kỳ{f.month !== "all" && ` ${fmtDate(monthEnd(f.month) < today ? monthEnd(f.month) : today)}`} · {rows.length} dòng</> : <>{rows.length} dòng{f.month !== "all" && <> · {fmtMonth(f.month)}</>}{hidden > 0 && `, hiện ${SHOWN} dòng mới nhất`}</>}
                      <InfoTip>{book ? "Số xám: khoản chờ xác nhận, đã huỷ, hoặc trước ngày mở quỹ, không đổi số dư." : "Số xám không tính vào thu / chi: chuyển quỹ, guide chi từ tạm ứng, khoản chờ xác nhận, đã huỷ."}</InfoTip>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{n(book ? book.inflow : inSum)}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(book ? book.outflow : outSum)}</TableCell>
                    {book && <TableCell className="text-right tabular-nums">{n(book.closing)}</TableCell>}
                    <TableCell />
                  </TableRow>
                </TableFooter>
              </Table>
            </CardContent>
          </Card>
        </LedgerBulk>
      </PageBody>
    </>
  );
}
