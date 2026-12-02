"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Lock, Trash2, Unlock } from "lucide-react";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addFinEntry, deleteFinEntry, lockPeriod, saveAccount, saveStatement, saveSupplierInvoice, unlockPeriod } from "@/app/actions/finance";
import { FIN_ACCOUNT_KINDS, type FinAccount } from "@/lib/domain/accounting";
import { FIN_ACCOUNT_KIND_LABEL } from "@/lib/domain/labels";

type Opt = { id: string; name: string };

export function PeriodLockButton({ month, locked, disabled, unsettled }: { month: string; locked: boolean; disabled?: boolean; unsettled: number }) {
  const [pending, start] = useTransition();
  if (locked) {
    return (
      <Button variant="outline" size="sm" disabled={pending} onClick={() => {
        const reason = prompt(`Lý do mở khoá tháng ${month}:`);
        if (!reason?.trim()) return;
        start(async () => { const r = await unlockPeriod(month, reason); if (r.error) toast.error(r.error); else toast.success("Đã mở khoá"); });
      }}>
        <Unlock /> Mở khoá
      </Button>
    );
  }
  return (
    <Button size="sm" disabled={pending || disabled} title={disabled ? "Chỉ khoá được tháng đã qua" : undefined} onClick={() => {
      const warn = unsettled ? `\n\n⚠ Còn ${unsettled} tour chưa quyết toán — sau khi khoá phải mở khoá mới duyệt được.` : "";
      if (!confirm(`Khoá sổ tháng ${month}? Không thêm / sửa thu chi, hoá đơn, quyết toán có ngày trong tháng.${warn}`)) return;
      start(async () => { const r = await lockPeriod(month); if (r.error) toast.error(r.error); else toast.success("Đã khoá sổ"); });
    }}>
      <Lock /> Khoá sổ tháng
    </Button>
  );
}

export function FinEntryDialog({ accounts, today, defaultAccountId }: { accounts: Opt[]; today: string; defaultAccountId?: string }) {
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline">+ Bút toán quỹ</Button>}
      title="Thu / chi khác, chuyển quỹ, số dư đầu kỳ"
      description="Thu chi theo booking (khách trả, trả NCC, tạm ứng guide) tự vào sổ quỹ — không nhập lại ở đây."
      action={addFinEntry}
      successMessage="Đã ghi"
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Loại" htmlFor="kind">
            <NativeSelect id="kind" name="kind" defaultValue="OTHER_OUT">
              <option value="OPENING">Số dư đầu kỳ</option>
              <option value="TRANSFER">Chuyển quỹ</option>
              <option value="OTHER_IN">Thu khác</option>
              <option value="OTHER_OUT">Chi khác</option>
              <option value="BANK_FEE">Phí ngân hàng</option>
            </NativeSelect>
          </Field>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} /></Field>
          <Field label="Quỹ" htmlFor="accountId" error={e.accountId}>
            <NativeSelect id="accountId" name="accountId" defaultValue={defaultAccountId ?? accounts[0]?.id}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Quỹ nhận (khi chuyển quỹ)" htmlFor="toAccountId" error={e.toAccountId}>
            <NativeSelect id="toAccountId" name="toAccountId" defaultValue="">
              <option value="">—</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Số tiền (VND)" htmlFor="amount" error={e.amount} className="col-span-2"><Input id="amount" name="amount" inputMode="numeric" /></Field>
          <Field label="Nội dung" htmlFor="note" error={e.note} className="col-span-2"><Input id="note" name="note" placeholder="Rút tiền mặt nhập quỹ, phí SMS banking…" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteEntryButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <Button variant="ghost" size="icon" className="size-7" disabled={pending} onClick={() => confirm("Xoá bút toán này?") && start(async () => { const r = await deleteFinEntry(id); if (r.error) toast.error(r.error); else toast.success("Đã xoá"); })}>
      <Trash2 className="size-3.5" />
    </Button>
  );
}

export function StatementDialog({ accounts, today, defaultAccountId }: { accounts: Opt[]; today: string; defaultAccountId?: string }) {
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline">Đối chiếu sao kê</Button>}
      title="Số dư theo sao kê / kiểm quỹ"
      description="Nhập số dư thực tế cuối ngày để so với số dư trên sổ."
      action={saveStatement}
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Quỹ" htmlFor="accountId" error={e.accountId}>
            <NativeSelect id="accountId" name="accountId" defaultValue={defaultAccountId ?? accounts[0]?.id}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} /></Field>
          <Field label="Số dư (VND)" htmlFor="balance" error={e.balance} className="col-span-2"><Input id="balance" name="balance" inputMode="numeric" /></Field>
          <Field label="Ghi chú" htmlFor="note" className="col-span-2"><Input id="note" name="note" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function AccountDialog({ a }: { a?: FinAccount }) {
  return (
    <ActionDialog
      trigger={<Button size="sm" variant={a ? "ghost" : "outline"}>{a ? "Sửa" : "+ Thêm quỹ"}</Button>}
      title={a ? `Sửa quỹ ${a.name}` : "Thêm quỹ / tài khoản"}
      action={saveAccount.bind(null, a?.id ?? null)}
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên" htmlFor="name" error={e.name} className="col-span-2"><Input id="name" name="name" defaultValue={a?.name} placeholder="VCB công ty 0011…" /></Field>
          <Field label="Loại" htmlFor="kind">
            <NativeSelect id="kind" name="kind" defaultValue={a?.kind ?? "BANK"}>
              {FIN_ACCOUNT_KINDS.map((k) => <option key={k} value={k}>{FIN_ACCOUNT_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Tiền tệ" htmlFor="currency">
            <NativeSelect id="currency" name="currency" defaultValue={a?.currency ?? "VND"}><option>VND</option><option>USD</option></NativeSelect>
          </Field>
          <Field label="TK kế toán (MISA)" htmlFor="ledgerCode" hint="1111 tiền mặt · 1121 NH VND · 1122 NH ngoại tệ · 1131 tiền đang chuyển"><Input id="ledgerCode" name="ledgerCode" defaultValue={a?.ledgerCode} /></Field>
          <Field label="Thứ tự" htmlFor="sort"><Input id="sort" name="sort" inputMode="numeric" defaultValue={a?.sort ?? 100} /></Field>
          <Field label="Ghi chú" htmlFor="note" className="col-span-2"><Input id="note" name="note" defaultValue={a?.note} /></Field>
          {a && <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={a.active} /> Đang dùng</label>}
        </>
      )}
    </ActionDialog>
  );
}

export function SupplierInvoiceDialog({ s }: { s: { id: string; description: string; invoiceNo?: string; invoiceReceivedAt?: string; invoiceAmount?: number; invoiceVatAmount?: number; amount: number } }) {
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="ghost">{s.invoiceNo ? "Sửa" : "+ HĐ"}</Button>}
      title={`Hoá đơn NCC · ${s.description}`}
      action={saveSupplierInvoice.bind(null, s.id)}
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Số hoá đơn" htmlFor="invoiceNo"><Input id="invoiceNo" name="invoiceNo" defaultValue={s.invoiceNo} /></Field>
          <Field label="Ngày nhận" htmlFor="invoiceReceivedAt" error={e.invoiceReceivedAt}><Input id="invoiceReceivedAt" name="invoiceReceivedAt" type="date" defaultValue={s.invoiceReceivedAt} /></Field>
          <Field label="Tổng tiền trên HĐ" htmlFor="invoiceAmount" error={e.invoiceAmount} hint={`Chi phí trên phiếu: ${s.amount.toLocaleString("vi-VN")}đ`}><Input id="invoiceAmount" name="invoiceAmount" inputMode="numeric" defaultValue={s.invoiceAmount ?? ""} /></Field>
          <Field label="Tiền thuế GTGT" htmlFor="invoiceVatAmount" error={e.invoiceVatAmount}><Input id="invoiceVatAmount" name="invoiceVatAmount" inputMode="numeric" defaultValue={s.invoiceVatAmount ?? ""} /></Field>
        </>
      )}
    </ActionDialog>
  );
}
