"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { KeyRound, LogIn, Pencil, Plus } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { saveSettings, saveUser, setTempPassword } from "@/app/actions/settings";
import { startImpersonation } from "@/app/actions/impersonate";
import { ActionDialog, InlineActionForm } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ROLE_LABEL, TEAM_LABEL } from "@/lib/domain/labels";
import { ROLES, TEAMS, type Settings, type User } from "@/lib/domain/types";

export function UserDialog({ u }: { u?: User }) {
  return (
    <ActionDialog
      trigger={u ? <Button variant="ghost" size="icon" className="size-8" aria-label="Sửa"><Pencil className="size-4" /></Button> : <Button size="sm"><Plus /> Thêm người dùng</Button>}
      title={u ? `Sửa ${u.name}` : "Thêm người dùng"}
      description="Người dùng đăng nhập bằng mật khẩu: sau khi lưu, bấm biểu tượng chìa khoá để tạo mật khẩu tạm."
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
          <Field label="Team (chọn nhiều)" hint="Team Ops: được gán điều hành phụ trách khi gửi điều hành, có quyền sửa phiếu điều tour">
            <div className="flex flex-wrap gap-x-4 gap-y-2 pt-2 text-sm">
              {TEAMS.map((t) => (
                <Label key={t} className="font-normal">
                  <input type="checkbox" name={`team_${t}`} defaultChecked={u?.teams?.includes(t)} /> {TEAM_LABEL[t]}
                </Label>
              ))}
            </div>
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
          <Field label="WhatsApp (hiện trên chương trình gửi khách)" htmlFor="whatsapp"><Input id="whatsapp" name="whatsapp" defaultValue={u?.whatsapp} placeholder="+84 9xx xxx xxx" /></Field>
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
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureQuotes" className="mt-1" defaultChecked={s.features?.quotes === true} />
            <span>
              <b>Báo giá & chương trình trong app</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Tắt: ẩn soạn báo giá, link chương trình cho khách, khách xác nhận online — sales dùng link Google Docs/Sheets ở tab Tài liệu. Dữ liệu báo giá cũ (nếu có) vẫn giữ.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureSettlement" className="mt-1" defaultChecked={s.features?.settlement === true} />
            <span>
              <b>Kế toán & quyết toán tour</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: quỹ tiền, phí thu tiền, guide thu hộ / tạm ứng, quyết toán (gửi · duyệt · khoá), khoá sổ tháng, sổ quỹ, hoá đơn, xuất MISA. Tắt: mọi thứ như cũ, không khoá gì.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureChatReply" className="mt-1" defaultChecked={s.features?.chatReply === true} />
            <span>
              <b>Gửi tin trả lời khách qua Pancake từ app</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: sales / quản lý trả lời khách ngay trong app (Lead từ Pancake, mục Chat của chuyến đi). Tắt: nút gửi bị khoá — trả lời trên Pancake; xem chat, tạo request, gắn, bỏ qua vẫn dùng được.
              </span>
            </span>
          </label>
          <Field label="Tỉ giá USD → VND" htmlFor="usdRate" error={e.usdRate}><Input id="usdRate" name="usdRate" inputMode="numeric" defaultValue={s.usdRate} /></Field>
          <Field label="Ngưỡng cảnh báo margin cao (%)" htmlFor="highMarginThreshold" hint="Khi booking đang điều mà margin vượt ngưỡng → nghi chưa nhập đủ chi phí">
            <Input id="highMarginThreshold" name="highMarginThreshold" inputMode="decimal" defaultValue={s.highMarginThreshold} />
          </Field>
          <Field label="Margin tối thiểu B2C (%)" htmlFor="minMarginB2C"><Input id="minMarginB2C" name="minMarginB2C" inputMode="decimal" defaultValue={s.minMarginB2C} /></Field>
          <Field label="Margin tối thiểu đoàn ≥ 10 khách (%)" htmlFor="minMarginGroup10"><Input id="minMarginGroup10" name="minMarginGroup10" inputMode="decimal" defaultValue={s.minMarginGroup10} /></Field>
          <Field label="Margin tối thiểu đoàn > 20 khách (%)" htmlFor="minMarginGroup20"><Input id="minMarginGroup20" name="minMarginGroup20" inputMode="decimal" defaultValue={s.minMarginGroup20} /></Field>
          <Field label="% cọc gợi ý (trên land tour)" htmlFor="depositPercent"><Input id="depositPercent" name="depositPercent" inputMode="decimal" defaultValue={s.depositPercent ?? 30} /></Field>
          <Field label="Hiệu lực báo giá (ngày)" htmlFor="quoteValidDays" hint="Hiện trên chương trình gửi khách"><Input id="quoteValidDays" name="quoteValidDays" inputMode="numeric" defaultValue={s.quoteValidDays ?? 14} /></Field>
          <Field label="WhatsApp công ty" htmlFor="companyWhatsapp" hint="Nút “Chat on WhatsApp” trên chương trình (sales chưa có số riêng)"><Input id="companyWhatsapp" name="companyWhatsapp" defaultValue={s.companyWhatsapp} placeholder="+84 …" /></Field>
          <Field label="Email công ty" htmlFor="companyEmail"><Input id="companyEmail" name="companyEmail" defaultValue={s.companyEmail} /></Field>
          <Field label="Website" htmlFor="companyWebsite"><Input id="companyWebsite" name="companyWebsite" defaultValue={s.companyWebsite} /></Field>
          <Field label="Tên công ty (invoice)" htmlFor="companyName"><Input id="companyName" name="companyName" defaultValue={s.companyName} placeholder="EMOASIA TRAVEL" /></Field>
          <Field label="Điện thoại công ty (invoice)" htmlFor="companyPhone"><Input id="companyPhone" name="companyPhone" defaultValue={s.companyPhone} placeholder="(+84) …" /></Field>
          <Field label="Head office (invoice)" htmlFor="companyAddress"><Input id="companyAddress" name="companyAddress" defaultValue={s.companyAddress} /></Field>
          <Field label="Branch office (invoice)" htmlFor="companyBranch"><Input id="companyBranch" name="companyBranch" defaultValue={s.companyBranch} /></Field>
          <Field label="Hướng dẫn thanh toán (in cuối invoice)" htmlFor="invoicePaymentInfo" className="col-span-full" hint="Tài khoản ngân hàng, link OnePay / Wise… — tiếng Anh, khách đọc">
            <Textarea id="invoicePaymentInfo" name="invoicePaymentInfo" rows={4} defaultValue={s.invoicePaymentInfo} />
          </Field>
          <div />
          <Field label="Nguồn request (mỗi dòng 1 nguồn)" htmlFor="requestSources"><Textarea id="requestSources" name="requestSources" rows={6} defaultValue={s.requestSources.join("\n")} /></Field>
          <Field label="Phương thức thanh toán (mỗi dòng 1 loại)" htmlFor="paymentMethods"><Textarea id="paymentMethods" name="paymentMethods" rows={6} defaultValue={s.paymentMethods.join("\n")} /></Field>
        </>
      )}
    </InlineActionForm>
  );
}

export function TempPasswordButton({ userId, name }: { userId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [temp, setTemp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setTemp(null);
          setError(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8" aria-label="Đặt mật khẩu tạm" title="Đặt mật khẩu tạm">
          <KeyRound className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Đặt mật khẩu tạm cho {name}</DialogTitle>
          <DialogDescription>
            Mật khẩu cũ và mọi phiên đăng nhập của người này sẽ bị huỷ. Họ phải đổi mật khẩu ở lần đăng nhập đầu.
          </DialogDescription>
        </DialogHeader>
        {temp ? (
          <div className="space-y-2">
            <p className="text-sm">Mật khẩu tạm (chỉ hiện <b>một lần</b> — gửi riêng cho người dùng qua kênh an toàn):</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-md bg-muted px-3 py-2 font-mono text-base tracking-wider">{temp}</code>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  navigator.clipboard.writeText(temp);
                  toast.success("Đã copy");
                }}
              >
                Copy
              </Button>
            </div>
          </div>
        ) : (
          error && <p className="text-sm text-destructive">{error}</p>
        )}
        <DialogFooter>
          {!temp && (
            <Button
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await setTempPassword(userId);
                  if (r.error) setError(r.error);
                  else setTemp(r.tempPassword ?? null);
                })
              }
            >
              {pending ? "Đang tạo…" : "Tạo mật khẩu tạm"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Quản trị đăng nhập thay người dùng (không cần mật khẩu, hết hạn 1 giờ, ghi nhật ký) */
export function ImpersonateButton({ userId, name }: { userId: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8"
      aria-label={`Đăng nhập thay ${name}`}
      title="Đăng nhập thay"
      disabled={pending}
      onClick={() =>
        confirm(`Đăng nhập thay ${name}? Bạn sẽ thấy và thao tác như người này trong 1 giờ; mọi thao tác được ghi nhật ký.`) &&
        start(async () => {
          const r = await startImpersonation(userId);
          if (r?.error) toast.error(r.error);
        })
      }
    >
      <LogIn className="size-4" />
    </Button>
  );
}
