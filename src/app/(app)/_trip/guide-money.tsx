"use client";

import { useState } from "react";
import { Wallet } from "lucide-react";
import { advanceGuide } from "@/app/actions/guide-settle";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { MethodSelect } from "@/components/method-select";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { money } from "@/lib/format";

export interface GuideChoice {
  id: string;
  name: string;
  /** Có việc trong tour này (được phân công / nhận tiền dịch vụ) */
  onTour: boolean;
  /** Vé, ăn, chi hộ còn phải chi − tiền guide đang giữ */
  suggest: number;
}

/** Tạm ứng guide: điền sẵn vé + ăn + chi hộ của guide trong tour. Không có quyền tài chính → gửi đề nghị cho kế toán */
export function AdvanceGuideDialog({ bookingId, guides, funds, methods, today, requestOnly }: {
  bookingId: string; guides: GuideChoice[]; funds?: FundOption[]; methods: string[]; today: string; requestOnly?: boolean;
}) {
  const mine = guides.filter((g) => g.onTour), rest = guides.filter((g) => !g.onTour);
  const text = (id: string) => { const n = guides.find((g) => g.id === id)?.suggest ?? 0; return n > 0 ? String(n) : ""; };
  const first = mine.length === 1 ? mine[0].id : "";
  const [guide, setGuide] = useState(first);
  const [amount, setAmount] = useState(text(first));
  const suggest = guides.find((g) => g.id === guide)?.suggest ?? 0;
  const pick = (id: string) => { setGuide(id); setAmount(text(id)); };
  const opt = (g: GuideChoice) => <option key={g.id} value={g.id}>{g.name}</option>;
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline"><Wallet /> Tạm ứng guide</Button>}
      title={requestOnly ? "Đề nghị tạm ứng guide" : "Tạm ứng guide"}
      info="Tạm ứng = vé, ăn, khoản chi hộ trên tour. Công guide trả sau, lúc quyết toán."
      action={advanceGuide.bind(null, bookingId)}
      submitLabel={requestOnly ? "Gửi kế toán" : "Lưu"}
      successMessage={requestOnly ? "Đã gửi kế toán" : "Đã ghi tạm ứng"}
      formClassName="sm:grid-cols-2"
      onOpenChange={(o) => o && pick(first)}
    >
      {(e) => (
        <>
          <Field label="Guide" htmlFor="resourceId" error={e.resourceId}>
            <NativeSelect id="resourceId" name="resourceId" value={guide} onChange={(ev) => pick(ev.target.value)}>
              <option value="" disabled>— Chọn guide —</option>
              {mine.length > 0 ? <><optgroup label="Guide của tour">{mine.map(opt)}</optgroup><optgroup label="Khác">{rest.map(opt)}</optgroup></> : rest.map(opt)}
            </NativeSelect>
          </Field>
          <Field label="Số tiền (VND)" htmlFor="gamount" error={e.amount} hint={suggest > 0 ? `Vé, ăn, chi hộ trên phiếu: ${money(suggest)}đ` : undefined}>
            <MoneyInput id="gamount" name="amount" value={amount} onChange={setAmount} />
          </Field>
          {requestOnly ? (
            <Field label="Nơi nhận tiền" htmlFor="payeeInfo" className="sm:col-span-2" info="Số tài khoản của guide hoặc tiền mặt — chỉ lưu trên đề nghị này"><Input id="payeeInfo" name="payeeInfo" placeholder="Tiền mặt / ngân hàng, số TK" /></Field>
          ) : (
            <>
              <Field label="Ngày" htmlFor="gdate" error={e.date}><Input id="gdate" name="date" type="date" defaultValue={today} /></Field>
              <FundSelect funds={funds} label="Từ quỹ" required />
              {e.accountId && <p className="text-sm text-destructive sm:col-span-2">{e.accountId}</p>}
              <Field label="Phương thức" htmlFor="method"><MethodSelect methods={methods} /></Field>
            </>
          )}
          <Field label="Nội dung" htmlFor="gnote" className="sm:col-span-2"><Input id="gnote" name="note" /></Field>
        </>
      )}
    </ActionDialog>
  );
}
