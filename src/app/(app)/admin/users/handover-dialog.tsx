"use client";

import { UserRoundCog } from "lucide-react";
import { handOverEmail } from "@/app/actions/account-handover";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { retiredCode } from "@/lib/domain/account-handover";

export interface HandoverUser { id: string; name: string; email: string; salesCode?: string }

/** Email công ty đổi người giữ: khoá tài khoản cũ (giữ lịch sử), tạo tài khoản mới nhận email + mã */
export function HandoverDialog({ u, retired, work, staff, sales }: {
  u: HandoverUser;
  /** Đã nhường email: ẩn nút nhưng vẫn dựng hộp thoại, để thông báo sau khi lưu kịp hiện */
  retired: boolean;
  work: { requests: number; sales: number; ops: number };
  /** Nhân viên Pancake đang ghép với tài khoản này */
  staff: string[];
  sales: { id: string; name: string }[];
}) {
  const stay = [work.sales && `${work.sales} booking chưa kết thúc`, work.ops && `${work.ops} tour đang điều hành`].filter(Boolean).join(" và ");
  return (
    <ActionDialog
      trigger={retired ? undefined : <Button variant="ghost" size="icon" className="size-8" aria-label={`Đổi người giữ email ${u.email}`} title="Đổi người giữ email"><UserRoundCog className="size-4" /></Button>}
      title={`Đổi người giữ ${u.email}`}
      description={`Tài khoản của ${u.name} bị khoá ngay, giữ nguyên lịch sử và hoa hồng. Người mới có tài khoản riêng với email này.${stay ? ` ${stay} vẫn đứng tên ${u.name}.` : ""}`}
      info="Vai trò, team, % hoa hồng, KPI, mã sales và ký hiệu code chép sang tài khoản mới, sửa lại được sau. Làm bước này trước rồi mới giao mật khẩu Google cho người mới."
      action={handOverEmail.bind(null, u.id)}
      submitLabel="Khoá người cũ & tạo người mới"
      successMessage="Đã đổi người giữ email"
    >
      {(e) => (
        <>
          <input type="hidden" name="email" value={u.email} />
          <Field label="Họ tên người mới *" htmlFor="newName" error={e.newName}><Input id="newName" name="newName" autoComplete="off" /></Field>
          <Field label="Tên gửi khách" htmlFor="ho-nickname"><Input id="ho-nickname" name="nickname" autoComplete="off" /></Field>
          <Field label="WhatsApp người mới" htmlFor="ho-whatsapp"><Input id="ho-whatsapp" name="whatsapp" placeholder="+84 9xx xxx xxx" /></Field>
          {u.salesCode && (
            <Field label={`Mã sales mới của ${u.name} *`} htmlFor="oldCode" error={e.oldCode} info={`Người mới nhận mã ${u.salesCode}. Khi import file cũ, dòng của người cũ phải ghi mã này.`}>
              <Input id="oldCode" name="oldCode" defaultValue={retiredCode(u.salesCode, u.name)} />
            </Field>
          )}
          {work.requests > 0 && (
            <Field label={`${work.requests} request đang mở`} htmlFor="requestsTo" error={e.requestsTo}>
              <NativeSelect id="requestsTo" name="requestsTo" defaultValue="">
                <option value="">Để lại, chia sau ở Requests</option>
                <option value="new">Giao hết cho người mới</option>
                {sales.filter((s) => s.id !== u.id).map((s) => <option key={s.id} value={s.id}>Giao hết cho {s.name}</option>)}
              </NativeSelect>
            </Field>
          )}
          {staff.length > 0 && (
            <Label className="font-normal"><input type="checkbox" name="moveStaff" /> Người mới dùng lại tài khoản Pancake: {staff.join(", ")}</Label>
          )}
        </>
      )}
    </ActionDialog>
  );
}
