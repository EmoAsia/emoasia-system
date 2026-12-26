"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { settleGuide } from "@/app/actions/guide-settle";
import { Field, NativeSelect } from "@/components/form-field";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { InfoTip } from "@/components/info-tip";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRun } from "@/components/use-run";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface SettleRow { id: string; name: string; sub: string; due: number; /** Người nhận tiền là guide này */ mine: boolean }
type Extra = { key: number; category: (typeof EXTRA_CATS)[number]; description: string; amount: string };
const EXTRA_CATS = ["MEAL", "TICKET", "TRANSPORT", "GUIDE", "OTHER"] as const;

export function GuideSettleForm({ bookingId, guideId, guideName, rows, held, advance, collected, spend, returned, waitingIn, waitingBack, askedSettle, ended, closed, direct, funds, today }: {
  bookingId: string; guideId: string; guideName: string; rows: SettleRow[];
  held: number; advance: number; collected: number; spend: number; returned: number;
  /** Tiền khách guide thu hộ, chờ kế toán xác nhận: đã ở tay guide nên không chi bù thêm phần đó */
  waitingIn: number;
  /** Hoàn ứng điều hành đã báo, chờ kế toán xác nhận */
  waitingBack: number;
  /** Đề nghị chi bù đang chờ kế toán */
  askedSettle: number;
  ended: boolean; closed: boolean; direct: boolean; funds?: FundOption[]; today: string;
}) {
  // Dòng của guide tick sẵn đúng số dự kiến; khoản NCC khác thì guide trả hộ mới tick
  const [sel, setSel] = useState<Record<string, string>>(() => Object.fromEntries(rows.filter((r) => r.mine).map((r) => [r.id, String(r.due)])));
  const [extras, setExtras] = useState<Extra[]>([]);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [finish, setFinish] = useState(ended);
  const [accountId, setAccountId] = useState("");
  const [payeeInfo, setPayeeInfo] = useState("");
  const [pending, start] = useRun();
  const n = (v: string) => Number(v) || 0;
  const now = Object.values(sel).reduce((t, v) => t + n(v), 0) + extras.reduce((t, x) => t + n(x.amount), 0);
  const after = Math.round(held - now);
  const back = after - waitingBack, owe = -after - askedSettle - waitingIn;
  const action = finish && back > 0.5 ? "back" : finish && owe > 0.5 ? "owe" : null;
  const setExtra = (key: number, p: Partial<Extra>) => setExtras((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const mine = rows.filter((r) => r.mine), others = rows.filter((r) => !r.mine);
  const count = Object.values(sel).filter((v) => n(v) > 0).length + extras.length;
  const save = () => start(async () => {
    if (extras.some((x) => !x.description.trim() || !n(x.amount))) return void toast.error("Khoản phát sinh cần nội dung và số tiền");
    if (action && (action === "back" || direct) && funds?.length && !accountId) return void toast.error("Chọn quỹ");
    const r = await settleGuide(bookingId, guideId, {
      date, held, note: note || undefined,
      items: Object.entries(sel).filter(([, v]) => n(v) > 0).map(([serviceId, v]) => ({ serviceId, due: rows.find((x) => x.id === serviceId)!.due, actual: n(v) })),
      extras: extras.map((x) => ({ category: x.category, description: x.description, amount: n(x.amount) })),
      giveBack: action === "back" ? { amount: back, accountId: accountId || undefined } : undefined,
      topUp: action === "owe" ? { amount: owe, accountId: direct ? accountId || undefined : undefined, payeeInfo: payeeInfo || undefined } : undefined,
    });
    if (r.error) toast.error(r.error);
    else toast.success("Đã ghi quyết toán");
  });
  const line = (r: SettleRow) => {
    const on = r.id in sel, diff = on ? n(sel[r.id]) - r.due : 0;
    return (
      <li key={r.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-sm", !on && "print:hidden")}>
        <label className="flex min-w-0 flex-1 basis-48 items-start gap-2.5">
          <input type="checkbox" className="mt-0.5 size-4 accent-primary print:hidden" checked={on} onChange={(e) => setSel((s) => { const x = { ...s }; if (e.target.checked) x[r.id] = String(r.due); else delete x[r.id]; return x; })} />
          <span className="min-w-0"><span className="block font-medium">{r.name}</span><span className="block text-xs text-muted-foreground">{r.sub}</span></span>
        </label>
        <span className="ml-auto text-right text-xs text-muted-foreground tabular-nums">dự kiến {money(r.due)}{!!diff && <span className={cn("block", diff > 0 ? "text-rose-700" : "text-emerald-700")}>{diff > 0 ? "+" : "−"}{money(Math.abs(diff))}</span>}</span>
        <MoneyInput aria-label={`Thực chi ${r.name}`} className="h-8 w-32 text-right print:border-0 print:shadow-none" disabled={!on} value={on ? sel[r.id] : ""} onChange={(v) => setSel((s) => ({ ...s, [r.id]: v }))} />
      </li>
    );
  };
  const sum = (label: string, v: number, cls?: string) => <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className={cn("tabular-nums", cls)}>{v < 0 ? "−" : ""}{money(Math.abs(v))}</dd></div>;
  return (
    <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-4">
        <section>
          <h3 className="mb-2 flex items-center text-[15px] font-semibold">Khoản guide trả<InfoTip>Dịch vụ có người nhận tiền là {guideName}, gồm cả công guide. Thực chi khác dự kiến thì chi phí trên phiếu điều tour đổi theo thực chi.</InfoTip></h3>
          <ul className="divide-y rounded-xl border bg-card">
            {mine.map(line)}
            {extras.map((x) => (
              <li key={x.key} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                <NativeSelect aria-label="Loại khoản phát sinh" className="h-8 w-40" value={x.category} onChange={(e) => setExtra(x.key, { category: e.target.value as Extra["category"] })}>{EXTRA_CATS.map((c) => <option key={c} value={c}>{SERVICE_CATEGORY_LABEL[c]}</option>)}</NativeSelect>
                <Input aria-label="Nội dung khoản phát sinh" className="h-8 min-w-40 flex-1" autoFocus placeholder="Nước, phí gửi xe, thuốc…" value={x.description} onChange={(e) => setExtra(x.key, { description: e.target.value })} />
                <MoneyInput aria-label="Số tiền khoản phát sinh" className="h-8 w-32 text-right" value={x.amount} onChange={(v) => setExtra(x.key, { amount: v })} />
                <Button type="button" variant="ghost" size="icon" className="size-8 print:hidden" aria-label="Bỏ khoản phát sinh" onClick={() => setExtras((xs) => xs.filter((y) => y.key !== x.key))}><X className="size-4" /></Button>
              </li>
            ))}
            {!mine.length && !extras.length && <li className="px-4 py-3 text-sm text-muted-foreground">Không còn dịch vụ nào của guide chưa quyết toán</li>}
            {!closed && (
              <li className="px-2 py-1.5 print:hidden"><Button type="button" variant="ghost" size="sm" onClick={() => setExtras((xs) => [...xs, { key: Date.now(), category: "OTHER", description: "", amount: "" }])}><Plus /> Khoản phát sinh</Button></li>
            )}
          </ul>
        </section>
        {others.length > 0 && (
          <section className={others.some((r) => r.id in sel) ? undefined : "print:hidden"}>
            <h3 className="mb-2 flex items-center text-[15px] font-semibold">Vé, ăn, khoản khác của tour chưa trả<InfoTip>Khoản của nhà hàng, điểm tham quan… mà guide đã trả hộ bằng tiền mặt: tick để tính vào quyết toán.</InfoTip></h3>
            <ul className="divide-y rounded-xl border bg-card">{others.map(line)}</ul>
          </section>
        )}
      </div>
      <div className="space-y-3 rounded-xl border bg-card p-4 text-sm @4xl:sticky @4xl:top-32">
        <dl className="space-y-1.5">
          {sum("Tạm ứng", advance)}
          {collected > 0 && sum("Thu hộ khách", collected)}
          {spend > 0 && sum("Đã quyết toán", -spend)}
          {returned > 0 && sum("Đã hoàn ứng", -returned)}
          {sum(`Chi lần này${count ? ` (${count})` : ""}`, -now)}
          {waitingIn > 0 && sum("Thu hộ chờ xác nhận", waitingIn)}
          {waitingBack > 0 && sum("Hoàn ứng chờ xác nhận", -waitingBack)}
          {askedSettle > 0 && sum("Đang đề nghị chi bù", askedSettle)}
          <div className="flex justify-between gap-3 border-t pt-2 text-base font-semibold">
            <dt>{back > 0.5 ? "Guide hoàn lại" : owe > 0.5 ? "Công ty chi bù" : "Còn lại"}</dt>
            <dd className={cn("tabular-nums", (back > 0.5 || owe > 0.5) && "text-amber-700")}>{money(back > 0.5 ? back : owe > 0.5 ? owe : 0)}</dd>
          </div>
        </dl>
        <div className="space-y-3 print:hidden">
          <Field label="Ngày" htmlFor="settle-date"><Input id="settle-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          {(back > 0.5 || owe > 0.5) && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={finish} onChange={(e) => setFinish(e.target.checked)} />
              <span>{back > 0.5 ? `Guide đã nộp lại ${money(back)}đ` : direct ? `Chi bù ${money(owe)}đ cho guide` : `Gửi kế toán đề nghị chi bù ${money(owe)}đ`}</span>
            </label>
          )}
          {action && (action === "back" || direct) && <FundSelect id="settle-fund" funds={funds} label={action === "back" ? "Vào quỹ" : "Từ quỹ"} value={accountId} onChange={setAccountId} required />}
          {action === "back" && !direct && <p className="text-xs text-amber-700">Kế toán xác nhận tiền về rồi mới trừ vào số guide giữ.</p>}
          {action === "owe" && !direct && <Field label="Nơi nhận tiền" htmlFor="settle-payee"><Input id="settle-payee" value={payeeInfo} onChange={(e) => setPayeeInfo(e.target.value)} placeholder="Tiền mặt / ngân hàng, số TK" /></Field>}
          <Field label="Ghi chú" htmlFor="settle-note"><Input id="settle-note" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <Button className="w-full" disabled={pending || (!now && !action)} onClick={save}>{pending ? "Đang lưu…" : "Ghi quyết toán"}</Button>
        </div>
      </div>
    </div>
  );
}
