"use client";

import { Pencil, Plus } from "lucide-react";
import { saveSettings, saveUser } from "@/app/actions/settings";
import { ActionDialog, InlineActionForm } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ROLE_LABEL } from "@/lib/domain/labels";
import { ROLES, type Settings, type User } from "@/lib/domain/types";

export function UserDialog({ u }: { u?: User }) {
  return (
    <ActionDialog
      trigger={u ? <Button variant="ghost" size="icon" className="size-8" aria-label="Sửa"><Pencil className="size-4" /></Button> : <Button size="sm"><Plus /> Thêm người dùng</Button>}
      title={u ? `Sửa ${u.name}` : "Thêm người dùng"}
      description="Người dùng đăng nhập bằng mật khẩu sẽ nhận mật khẩu tạm và phải đổi ở lần đầu (giai đoạn backend)."
      action={saveUser.bind(null, u?.id ?? null)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Họ tên *" htmlFor="name" error={e.name}><Input id="name" name="name" defaultValue={u?.name} /></Field>
          <Field label="Email *" htmlFor="email" error={e.email}><Input id="email" name="email" type="email" defaultValue={u?.email} /></Field>
          <Field label="Vai trò" htmlFor="role">
            <NativeSelect id="role" name="role" defaultValue={u?.role ?? "SALES"}>
              {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </NativeSelect>
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Mã sales" htmlFor="salesCode"><Input id="salesCode" name="salesCode" defaultValue={u?.salesCode} placeholder="sales_10" /></Field>
            <Field label="Ký hiệu code" htmlFor="codeTag"><Input id="codeTag" name="codeTag" defaultValue={u?.codeTag} placeholder="S10" /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3 sm:col-span-2">
            <Field label="HH solo (%)" htmlFor="rateSolo"><Input id="rateSolo" name="rateSolo" inputMode="decimal" defaultValue={((u?.rateSolo ?? 0.08) * 100).toString()} /></Field>
            <Field label="Cặp — chính (%)" htmlFor="ratePairMain"><Input id="ratePairMain" name="ratePairMain" inputMode="decimal" defaultValue={((u?.ratePairMain ?? 0.05) * 100).toString()} /></Field>
            <Field label="Cặp — phụ (%)" htmlFor="ratePairSub"><Input id="ratePairSub" name="ratePairSub" inputMode="decimal" defaultValue={((u?.ratePairSub ?? 0.03) * 100).toString()} /></Field>
          </div>
          <Field label="KPI doanh thu / tháng" htmlFor="kpiTarget"><Input id="kpiTarget" name="kpiTarget" inputMode="numeric" defaultValue={u?.kpiTarget ?? 120000000} /></Field>
          <Field label="Cách đăng nhập" error={e.google}>
            <div className="flex flex-wrap gap-4 pt-2 text-sm">
              <Label className="font-normal"><input type="checkbox" name="google" defaultChecked={u ? u.loginMethods.includes("google") : true} /> Google Workspace</Label>
              <Label className="font-normal"><input type="checkbox" name="password" defaultChecked={u?.loginMethods.includes("password")} /> Email + mật khẩu</Label>
            </div>
          </Field>
          <Label className="font-normal sm:col-span-2"><input type="checkbox" name="active" defaultChecked={u ? u.active : true} /> Đang hoạt động (bỏ tick = khoá tài khoản, mất quyền ngay)</Label>
        </>
      )}
    </ActionDialog>
  );
}

export function SettingsForm({ s }: { s: Settings }) {
  return (
    <InlineActionForm action={saveSettings} submitLabel="Lưu thông số" className="max-w-3xl sm:grid-cols-2">
      {(e) => (
        <>
          <Field label="Tỉ giá USD → VND" htmlFor="usdRate" error={e.usdRate}><Input id="usdRate" name="usdRate" inputMode="numeric" defaultValue={s.usdRate} /></Field>
          <Field label="Ngưỡng cảnh báo margin cao (%)" htmlFor="highMarginThreshold" hint="Khi booking đang điều mà margin vượt ngưỡng → nghi chưa nhập đủ chi phí">
            <Input id="highMarginThreshold" name="highMarginThreshold" inputMode="decimal" defaultValue={s.highMarginThreshold} />
          </Field>
          <Field label="Margin tối thiểu B2C (%)" htmlFor="minMarginB2C"><Input id="minMarginB2C" name="minMarginB2C" inputMode="decimal" defaultValue={s.minMarginB2C} /></Field>
          <Field label="Margin tối thiểu đoàn ≥ 10 khách (%)" htmlFor="minMarginGroup10"><Input id="minMarginGroup10" name="minMarginGroup10" inputMode="decimal" defaultValue={s.minMarginGroup10} /></Field>
          <Field label="Margin tối thiểu đoàn > 20 khách (%)" htmlFor="minMarginGroup20"><Input id="minMarginGroup20" name="minMarginGroup20" inputMode="decimal" defaultValue={s.minMarginGroup20} /></Field>
          <div />
          <Field label="Nguồn request (mỗi dòng 1 nguồn)" htmlFor="requestSources"><Textarea id="requestSources" name="requestSources" rows={6} defaultValue={s.requestSources.join("\n")} /></Field>
          <Field label="Phương thức thanh toán (mỗi dòng 1 loại)" htmlFor="paymentMethods"><Textarea id="paymentMethods" name="paymentMethods" rows={6} defaultValue={s.paymentMethods.join("\n")} /></Field>
        </>
      )}
    </InlineActionForm>
  );
}
