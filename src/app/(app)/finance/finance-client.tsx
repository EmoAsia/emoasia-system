"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Lock, Trash2, Unlock } from "lucide-react";
import { ActionDialog } from "@/components/action-dialog";
import { InfoTip } from "@/components/info-tip";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { deleteFinEntry, lockPeriod, saveAccount, saveCategory, saveFinEntry, saveStatement, saveSupplierInvoice, unlockPeriod } from "@/app/actions/finance";
import { FIN_ACCOUNT_KINDS, FIN_DIRECTIONS, PL_GROUPS, type FinAccount, type FinCategory, type FinEntry } from "@/lib/domain/accounting";
import { FIN_ACCOUNT_KIND_LABEL, FIN_DIRECTION_LABEL, PL_GROUP_LABEL } from "@/lib/domain/labels";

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

export type CategoryOpt = Pick<FinCategory, "id" | "name" | "direction" | "plGroup" | "active">;
type EntryEdit = Pick<FinEntry, "id" | "accountId" | "date" | "kind" | "amount" | "note" | "categoryId" | "periodMonth" | "allocateMonths" | "counterparty" | "docNo" | "receiptUrl">;

/** Ghi / sửa bút toán quỹ. Thu chi theo booking (khách trả, trả NCC, tạm ứng guide) tự vào sổ quỹ — không nhập lại ở đây. */
export function FinEntryDialog({ accounts, categories, today, defaultAccountId, entry }: { accounts: Opt[]; categories: CategoryOpt[]; today: string; defaultAccountId?: string; entry?: EntryEdit }) {
  return (
    <ActionDialog
      trigger={entry ? <Button variant="ghost" size="sm" className="h-7 px-2 text-xs">Sửa</Button> : <Button size="sm" variant="outline">+ Thu / chi</Button>}
      title={entry ? "Sửa bút toán" : "Thu / chi ngoài tour, chuyển quỹ, số dư đầu kỳ"}
      info="Thu chi theo booking (khách trả, trả NCC, tạm ứng guide) tự vào sổ quỹ — không nhập lại ở đây. Chi phí tour ghi ở Phiếu điều tour của booking."
      action={saveFinEntry.bind(null, entry?.id ?? null)}
      successMessage="Đã ghi"
      formClassName="grid-cols-2"
    >
      {(e) => <EntryFields e={e} accounts={accounts} categories={categories} today={today} defaultAccountId={defaultAccountId} entry={entry} />}
    </ActionDialog>
  );
}

function EntryFields({ e, accounts, categories, today, defaultAccountId, entry }: { e: Record<string, string>; accounts: Opt[]; categories: CategoryOpt[]; today: string; defaultAccountId?: string; entry?: EntryEdit }) {
  const initialKind = entry ? (entry.kind === "BANK_FEE" ? "OTHER_OUT" : entry.kind) : "OTHER_OUT";
  const [kind, setKind] = useState<string>(initialKind);
  const [categoryId, setCategoryId] = useState(entry?.categoryId ?? "");
  const flow = kind === "OTHER_IN" || kind === "OTHER_OUT";
  const dir = kind === "OTHER_IN" ? "IN" : "OUT";
  const usable = categories.filter((c) => c.direction === dir && (c.active || c.id === entry?.categoryId));
  const cat = categories.find((c) => c.id === categoryId);
  const accrual = flow && cat && cat.plGroup !== "NON_PL";
  return (
    <>
      <Field label="Loại" htmlFor="kind">
        <NativeSelect id="kind" name="kind" value={kind} disabled={!!entry && (entry.kind === "TRANSFER" || entry.kind === "OPENING")} onChange={(ev) => { setKind(ev.target.value); setCategoryId(""); }}>
          <option value="OTHER_OUT">Chi</option>
          <option value="OTHER_IN">Thu</option>
          {!entry && <option value="TRANSFER">Chuyển quỹ</option>}
          {!entry && <option value="OPENING">Số dư đầu kỳ</option>}
        </NativeSelect>
      </Field>
      <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={entry?.date ?? today} /></Field>
      {flow && (
        <Field label="Danh mục" htmlFor="categoryId" error={e.categoryId} className="col-span-2">
          <NativeSelect id="categoryId" name="categoryId" value={categoryId} onChange={(ev) => setCategoryId(ev.target.value)}>
            <option value="">— Chọn danh mục —</option>
            {PL_GROUPS.map((g) => {
              const xs = usable.filter((c) => c.plGroup === g);
              return xs.length ? <optgroup key={g} label={PL_GROUP_LABEL[g]}>{xs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup> : null;
            })}
          </NativeSelect>
        </Field>
      )}
      <Field label={kind === "OTHER_IN" ? "Quỹ nhận" : "Quỹ"} htmlFor="accountId" error={e.accountId}>
        <NativeSelect id="accountId" name="accountId" defaultValue={entry?.accountId ?? defaultAccountId ?? accounts[0]?.id}>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </NativeSelect>
      </Field>
      {kind === "TRANSFER" ? (
        <Field label="Quỹ nhận" htmlFor="toAccountId" error={e.toAccountId}>
          <NativeSelect id="toAccountId" name="toAccountId" defaultValue="">
            <option value="">—</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </NativeSelect>
        </Field>
      ) : (
        <Field label="Số tiền (VND)" htmlFor="amount" error={e.amount}><Input id="amount" name="amount" inputMode="numeric" defaultValue={entry ? Math.abs(entry.amount) : undefined} /></Field>
      )}
      {kind === "TRANSFER" && <Field label="Số tiền (VND)" htmlFor="amount" error={e.amount} className="col-span-2"><Input id="amount" name="amount" inputMode="numeric" /></Field>}
      <Field label="Nội dung" htmlFor="note" error={e.note} className="col-span-2"><Input id="note" name="note" defaultValue={entry?.note} placeholder={flow ? "Tiền thuê VP tháng 12, Google Ads tuần 2…" : "Rút tiền mặt nhập quỹ…"} /></Field>
      {flow && (
        <>
          <Field label={kind === "OTHER_IN" ? "Nhận từ" : "Trả cho"} htmlFor="counterparty"><Input id="counterparty" name="counterparty" defaultValue={entry?.counterparty} /></Field>
          <Field label="Số HĐ / chứng từ" htmlFor="docNo"><Input id="docNo" name="docNo" defaultValue={entry?.docNo} /></Field>
          <Field label="Link chứng từ" htmlFor="receiptUrl" error={e.receiptUrl} className="col-span-2"><Input id="receiptUrl" name="receiptUrl" type="url" defaultValue={entry?.receiptUrl} placeholder="https://drive.google.com/…" /></Field>
        </>
      )}
      {accrual && (
        <>
          <Field label="Hạch toán từ tháng" htmlFor="periodMonth" error={e.periodMonth} info="Tháng chi phí thuộc về (để trống = tháng của ngày chi). Ví dụ trả tiền thuê tháng 1 vào cuối tháng 12 → chọn tháng 1.">
            <Input id="periodMonth" name="periodMonth" type="month" defaultValue={entry?.periodMonth} />
          </Field>
          <Field label="Phân bổ (số tháng)" htmlFor="allocateMonths" error={e.allocateMonths} info="Chi phí trả trước nhiều tháng (thuê VP 6 tháng, phần mềm năm, thiết bị…) chia đều cho N tháng trên báo cáo KQKD.">
            <Input id="allocateMonths" name="allocateMonths" inputMode="numeric" defaultValue={entry?.allocateMonths ?? 1} />
          </Field>
        </>
      )}
    </>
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
      info="Nhập số dư thực tế cuối ngày để so với số dư trên sổ."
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
          <Field label="TK kế toán (MISA)" htmlFor="ledgerCode" info="1111 tiền mặt · 1121 NH VND · 1122 NH ngoại tệ · 1131 tiền đang chuyển"><Input id="ledgerCode" name="ledgerCode" defaultValue={a?.ledgerCode} /></Field>
          <Field label="Thứ tự" htmlFor="sort"><Input id="sort" name="sort" inputMode="numeric" defaultValue={a?.sort ?? 100} /></Field>
          <Field label="Ghi chú" htmlFor="note" className="col-span-2"><Input id="note" name="note" defaultValue={a?.note} /></Field>
          {a && <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={a.active} /> Đang dùng</label>}
        </>
      )}
    </ActionDialog>
  );
}

export function CategoryDialog({ c }: { c?: FinCategory }) {
  return (
    <ActionDialog
      trigger={<Button size="sm" variant={c ? "ghost" : "outline"}>{c ? "Sửa" : "+ Thêm danh mục"}</Button>}
      title={c ? `Sửa danh mục ${c.name}` : "Thêm danh mục thu / chi"}
      action={saveCategory.bind(null, c?.id ?? null)}
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên" htmlFor="name" error={e.name} className="col-span-2"><Input id="name" name="name" defaultValue={c?.name} placeholder="Thuê văn phòng, Google Ads…" /></Field>
          <Field label="Thu / chi" htmlFor="direction" error={e.direction}>
            <NativeSelect id="direction" name="direction" defaultValue={c?.direction ?? "OUT"}>
              {FIN_DIRECTIONS.map((k) => <option key={k} value={k}>{FIN_DIRECTION_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Nhóm trên báo cáo KQKD" htmlFor="plGroup" info="Không vào lãi lỗ: trả lương (đã tính từ bảng lương), nộp thuế, góp vốn, vay / trả gốc vay — chỉ là dòng tiền.">
            <NativeSelect id="plGroup" name="plGroup" defaultValue={c?.plGroup ?? "ADMIN"}>
              {PL_GROUPS.map((k) => <option key={k} value={k}>{PL_GROUP_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="TK kế toán (MISA)" htmlFor="ledgerCode" info="TK Nợ khi chi / TK Có khi thu. 641x bán hàng · 642x quản lý · 515 / 635 tài chính · 711 / 811 khác"><Input id="ledgerCode" name="ledgerCode" defaultValue={c?.ledgerCode} /></Field>
          <Field label="Thứ tự" htmlFor="sort"><Input id="sort" name="sort" inputMode="numeric" defaultValue={c?.sort ?? 100} /></Field>
          <Field label="Ghi chú" htmlFor="note" className="col-span-2"><Input id="note" name="note" defaultValue={c?.note} /></Field>
          <label className="col-span-2 flex items-center gap-2 text-sm">
            <input type="checkbox" name="isPayroll" defaultChecked={c?.isPayroll} /> Lương ghi tay
            <InfoTip>Chỉ tính vào Kết quả kinh doanh ở tháng chưa có bảng lương HR. Tháng đã có bảng lương thì số ghi tay bị bỏ qua (tránh tính hai lần).</InfoTip>
          </label>
          {c && <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={c.active} /> Đang dùng</label>}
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
