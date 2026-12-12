import Link from "next/link";
import { Download } from "lucide-react";
import { FinanceNav } from "../_lib/finance-nav";
import { financePage } from "../_lib/context";
import { ApproveTourDialog, ConfirmTxnButtons, TxnConfirmTag, TxnDialog, VoidTxnButton, type TxnFormData } from "../_lib/finance-client";
import { InfoTip } from "@/components/info-tip";
import { NativeSelect } from "@/components/form-field";
import { PageBody, PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ledgerView, parseLedgerFilter, pendingByBooking } from "@/lib/data/finance-ledger";
import { supplierExtras } from "@/lib/data/suppliers";
import { fmtDate, fmtMonth } from "@/lib/domain/dates";
import { fundBalances, toRequestedSupplierPayments } from "@/lib/domain/finance/txn";
import { TXN_KINDS } from "@/lib/domain/finance/types";
import { FIN_ACCOUNT_KIND_LABEL, TXN_KIND_LABEL } from "@/lib/domain/labels";
import { bankUnverified } from "@/lib/domain/supplier-alerts";
import { isOutstanding, supplierLines } from "@/lib/domain/supplier-ledger";
import { money } from "@/lib/format";
import { canConfirmTxn, canVoidTxn } from "@/lib/rbac";
import { cn } from "@/lib/utils";

export const metadata = { title: "Thu chi · Tài chính" };
export const dynamic = "force-dynamic";

export default async function TxnsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, d, tabs, today, closeCount, confirmCount } = await financePage("txns");
  const f = parseLedgerFilter(await searchParams, today.slice(0, 7));
  const rows = ledgerView(d, f);
  const balances = fundBalances(d.finAccounts.filter((a) => a.active || d.finTxns.some((t) => t.accountId === a.id)), d.finTxns, d.settings.usdRate);
  const vndTotal = balances.filter((b) => b.account.currency === "VND").reduce((t, b) => t + b.balance, 0);
  const usdTotal = balances.filter((b) => b.account.currency === "USD").reduce((t, b) => t + b.balance, 0);
  const inSum = rows.filter((r) => !r.voided && !r.awaiting && r.signed > 0).reduce((t, r) => t + r.amount, 0);
  const outSum = rows.filter((r) => !r.voided && !r.awaiting && r.signed < 0).reduce((t, r) => t + r.amount, 0);
  const noFund = d.finTxns.filter((t) => !t.voidedAt && !t.accountId && t.kind !== "GUIDE_SPEND" && (f.month === "all" || t.date.startsWith(f.month))).length;

  const holders = [...new Set([...(d.settings.fundHolders ?? []), ...d.finAccounts.map((a) => a.holder).filter((h): h is string => !!h)])];
  const ex = await supplierExtras();
  const bk = new Map(d.bookings.map((b) => [b.id, b]));
  const supById = new Map(d.suppliers.map((x) => [x.id, x]));
  const form: TxnFormData = {
    funds: d.finAccounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, currency: a.currency, holder: a.holder })),
    categories: d.finCategories.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name, direction: c.direction })),
    guides: d.resources.filter((r) => r.kind === "GUIDE" && r.active).map((r) => ({ id: r.id, name: r.name })),
    bookings: d.bookings.filter((b) => b.status !== "CANCELLED" || b.opsStatus !== "NOT_SENT").map((b) => ({ bookingNo: b.bookingNo, code: b.code, customer: b.customerName })),
    // Còn ghi trả được = chưa trả và chưa có đề nghị chờ duyệt
    payables: supplierLines(d.services, toRequestedSupplierPayments(d.finTxns), d.bookings, (id) => supById.get(id))
      .filter(isOutstanding)
      .sort((a, c) => (a.dueDate ?? "9").localeCompare(c.dueDate ?? "9"))
      .map((l) => ({ id: l.service.id, bookingNo: bk.get(l.service.bookingId)?.bookingNo ?? "", bookingCode: bk.get(l.service.bookingId)?.code ?? "", label: `${l.name} · ${l.service.description}`, due: l.due, unverified: !!l.supplierId && bankUnverified(ex.banksOf.get(l.supplierId) ?? []) })),
    usdRate: d.settings.usdRate,
    methods: d.settings.paymentMethods,
    today,
  };
  // Chờ duyệt / xác nhận gom theo tour (chỉ khi lọc "Chờ duyệt")
  const tourPending = f.pendingConfirm && canConfirmTxn(user)
    ? [...pendingByBooking(d).entries()].map(([id, items]) => ({ b: bk.get(id)!, items })).filter((x) => x.b).sort((a, c) => a.b.startDate.localeCompare(c.b.startDate))
    : [];
  const qs = new URLSearchParams(Object.entries({ m: f.month, acc: f.accountId ?? "", holder: f.holder ?? "", kind: f.kind ?? "", q: f.q ?? "", voided: f.voided ? "1" : "", inv: f.noInvoice ? "missing" : "", confirm: f.pendingConfirm ? "pending" : "" }).filter(([, v]) => v));
  const months = Array.from({ length: 18 }, (_, i) => {
    const [y, m] = today.slice(0, 7).split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
  });

  return (
    <>
      <PageHeader
        title="Tài chính"
        info="Mọi khoản tiền đi qua một sổ: tiền khách, trả NCC (lô trả gộp hiện 1 dòng), chi công ty, chuyển quỹ, tạm ứng guide. Huỷ thay cho xoá — giao dịch huỷ vẫn xem được (tick Hiện đã huỷ)."
        actions={
          <>
            <Button asChild variant="outline" size="sm"><a href={`/api/finance/txns?${qs}`}><Download /> Excel</a></Button>
            <TxnDialog data={form} />
          </>
        }
      />
      <PageBody>
        <FinanceNav tabs={tabs} active="txns" closeCount={closeCount} confirmCount={confirmCount} />

        <section aria-label="Số dư quỹ" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {balances.map((b) => (
            <Link key={b.account.id} href={`/finance/txns?m=all&acc=${b.account.id}`} className={cn("rounded-lg border p-3 hover:bg-muted/40", f.accountId === b.account.id && "border-primary")}>
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{FIN_ACCOUNT_KIND_LABEL[b.account.kind]}{b.account.holder && <> · {b.account.holder}</>}</span>
                {!b.account.active && <span>ngưng dùng</span>}
              </div>
              <div className="font-medium">{b.account.name}</div>
              <div className={cn("text-lg font-semibold tabular-nums", b.balance < 0 && "text-rose-600")}>{money(b.balance)} {b.account.currency === "USD" ? "USD" : "đ"}</div>
              <div className="text-xs text-muted-foreground">Đầu kỳ {money(b.opening)}{b.account.openingDate && <> ngày {fmtDate(b.account.openingDate)}</>} · thu {money(b.inflow)} · chi {money(b.outflow)}</div>
            </Link>
          ))}
          {balances.length === 0 && <p className="text-sm text-muted-foreground sm:col-span-2">Chưa có quỹ — Quản lý thêm quỹ và số dư đầu kỳ ở tab Quỹ & danh mục.</p>}
          {balances.length > 1 && (
            <div className="rounded-lg border border-dashed p-3">
              <div className="text-xs text-muted-foreground">Tổng các quỹ</div>
              <div className="text-lg font-semibold tabular-nums">{money(vndTotal)}đ</div>
              {usdTotal !== 0 && <div className="text-sm font-medium tabular-nums">+ {money(usdTotal)} USD</div>}
            </div>
          )}
        </section>

        <form method="get" className="flex flex-wrap items-end gap-2 print:hidden" aria-label="Lọc sổ thu chi">
          <label className="grid gap-1 text-xs text-muted-foreground">Tháng
            <NativeSelect name="m" defaultValue={f.month} className="h-8 w-36">
              <option value="all">Mọi tháng</option>
              {months.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">Quỹ
            <NativeSelect name="acc" defaultValue={f.accountId ?? ""} className="h-8 w-44">
              <option value="">Mọi quỹ</option>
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
            <Input name="q" defaultValue={f.q} className="h-8 w-48" placeholder="Code, khách, nội dung…" />
          </label>
          <label className="flex h-8 items-center gap-1.5 text-sm"><input type="checkbox" name="confirm" value="pending" defaultChecked={f.pendingConfirm} /> Chờ duyệt / xác nhận</label>
          <label className="flex h-8 items-center gap-1.5 text-sm"><input type="checkbox" name="inv" value="missing" defaultChecked={f.noInvoice} /> Chưa có hoá đơn</label>
          <label className="flex h-8 items-center gap-1.5 text-sm"><input type="checkbox" name="voided" value="1" defaultChecked={f.voided} /> Hiện đã huỷ</label>
          <Button size="sm" variant="secondary" type="submit">Lọc</Button>
        </form>

        {confirmCount > 0 && !f.pendingConfirm && <p className="text-sm text-amber-700"><Link href="/finance/txns?m=all&confirm=pending" className="underline">{confirmCount} khoản chờ Kế toán duyệt / xác nhận</Link> (điều hành / sales ghi).</p>}
        {noFund > 0 && <p className="text-sm text-amber-700">{noFund} giao dịch chưa ghi quỹ — không tính vào số dư quỹ nào.</p>}

        {tourPending.length > 0 && (
          <Card className="gap-2 py-3">
            <CardContent className="px-0">
              <h2 className="flex items-center px-4 pb-1 text-sm font-medium">Theo tour<InfoTip>Duyệt một lần mọi khoản chờ của một tour. Khoản không gắn booking (chi công ty) duyệt ở từng dòng bên dưới.</InfoTip></h2>
              <ul className="divide-y text-sm">
                {tourPending.map(({ b, items }) => (
                  <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5">
                    <Link href={`/bookings/${b.id}/ops`} className="font-mono hover:underline">{b.code}</Link>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{b.customerName} · {fmtDate(b.startDate)}</span>
                    <span className="tabular-nums">{items.length} khoản · {money(items.reduce((t, x) => t + x.amount, 0))}đ</span>
                    <ApproveTourDialog items={items} label={b.code} compact />
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <Card className="py-0">
          <CardContent className="overflow-x-auto px-0">
            <Table className="min-w-[56rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Ngày</TableHead>
                  <TableHead>Loại</TableHead>
                  <TableHead>Booking</TableHead>
                  <TableHead className="w-[34%]">Nội dung</TableHead>
                  <TableHead>Quỹ</TableHead>
                  <TableHead className="text-right">Thu</TableHead>
                  <TableHead className="text-right">Chi</TableHead>
                  <TableHead className="pr-4"><span className="sr-only">Thao tác</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.key} className={cn(r.voided && "text-muted-foreground line-through decoration-muted-foreground/50")}>
                    <TableCell className="pl-4 whitespace-nowrap">{fmtDate(r.date)}</TableCell>
                    <TableCell className="whitespace-nowrap">{r.kindLabel}</TableCell>
                    <TableCell className="text-xs">
                      {r.bookings.slice(0, 3).map((b) => <div key={b.id}><Link href={`/bookings/${b.id}`} className="font-mono hover:underline">{b.code}</Link></div>)}
                      {r.bookings.length > 3 && <div className="text-muted-foreground">+{r.bookings.length - 3} booking</div>}
                    </TableCell>
                    <TableCell className="text-sm">
                      {r.parts.length > 0 ? (
                        <details>
                          <summary className="cursor-pointer">{r.content}</summary>
                          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                            {r.parts.map((p) => <li key={p.id} className="flex justify-between gap-3"><span><span className="font-mono">{p.bookingCode}</span> · {p.text}</span><span className="tabular-nums">{money(p.amount)}</span></li>)}
                          </ul>
                        </details>
                      ) : r.content}
                      {r.by && <span className="text-xs text-muted-foreground"> · {r.by}</span>}
                      {!r.voided && <> <TxnConfirmTag needsConfirm={r.txns.some((t) => t.needsConfirm)} flagNote={r.txns.find((t) => t.flagNote)?.flagNote} awaiting={r.awaiting} /></>}
                    </TableCell>
                    <TableCell className="text-xs">{r.fund || <span className="text-amber-700">chưa ghi quỹ</span>}</TableCell>
                    <TableCell className="text-right tabular-nums text-emerald-700 dark:text-emerald-400">{r.signed > 0 ? money(r.amount) : ""}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", r.awaiting ? "text-muted-foreground" : "text-rose-700 dark:text-rose-400")}>{r.signed < 0 ? money(r.amount) : r.signed === 0 ? <span className="text-muted-foreground">{money(r.amount)}</span> : ""}</TableCell>
                    <TableCell className="pr-4 text-right">
                      {!r.voided && r.txns.some((t) => t.needsConfirm) && canConfirmTxn(user) && <ConfirmTxnButtons id={r.batchId ? undefined : r.txns[0].id} batchId={r.batchId} label={`${r.kindLabel} ${money(r.amount)}`} flagged={r.txns.some((t) => !!t.flagNote)} funds={form.funds} approve={r.awaiting ? { date: r.date, accountId: r.accountId, amount: r.amount, editAmount: !r.batchId && r.txns[0].currency === "VND" } : undefined} />}
                      {!r.voided && r.txns.every((t) => canVoidTxn(user, t)) && <VoidTxnButton id={r.batchId ? undefined : r.txns[0].id} batchId={r.batchId} label={`${r.kindLabel} ${money(r.amount)}`} />}
                    </TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && <TableRow><TableCell colSpan={8} className="py-8 text-center text-muted-foreground">Không có giao dịch</TableCell></TableRow>}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={5} className="pl-4">{rows.length} dòng{f.month !== "all" && <> · {fmtMonth(f.month)}</>}<InfoTip>Chuyển quỹ, guide chi từ tạm ứng và đề nghị chi chờ duyệt không tính vào thu / chi (số xám).</InfoTip></TableCell>
                  <TableCell className="text-right tabular-nums">{money(inSum)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(outSum)}</TableCell>
                  <TableCell />
                </TableRow>
              </TableFooter>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
