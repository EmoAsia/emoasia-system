"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useState } from "react";
import { toast } from "sonner";
import { KeyRound, LogIn, Pencil, Plus } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { saveUser, setTempPassword, signOutEverywhere } from "@/app/actions/settings";
import { startImpersonation } from "@/app/actions/impersonate";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRun } from "@/components/use-run";
import { ROLE_LABEL, TEAM_LABEL } from "@/lib/domain/labels";
import { addDays, todayISO } from "@/lib/domain/dates";
import { ROLES, TEAMS, type User } from "@/lib/domain/types";

/** 0.07 → "7" (không ra 7.000000000000001) */
const pctText = (r: number) => String(Number((r * 100).toFixed(4)));

/** Tỷ lệ hoa hồng; đổi tỷ lệ của người đang có thì hiện thêm ngày áp dụng */
function RateFields({ u, e }: { u?: User; e: Record<string, string> }) {
  const was = [pctText(u?.rateSolo ?? 0.08), pctText(u?.ratePairMain ?? 0.05), pctText(u?.ratePairSub ?? 0.03)];
  const [now, setNow] = useState(was);
  const changed = !!u && now.some((x, i) => x.trim().replace(",", ".") !== was[i]);
  const input = (i: number, name: "rateSolo" | "ratePairMain" | "ratePairSub", label: string) => (
    <Field label={label} htmlFor={name} error={e[name]}>
      <Input id={name} name={name} inputMode="decimal" value={now[i]} onChange={(ev) => setNow(now.map((x, k) => (k === i ? ev.target.value : x)))} />
    </Field>
  );
  return (
    <>
      <div className="grid grid-cols-3 gap-3 sm:col-span-2">
        {input(0, "rateSolo", "HH solo (%)")}
        {input(1, "ratePairMain", "Cặp — chính (%)")}
        {input(2, "ratePairSub", "Cặp — phụ (%)")}
      </div>
      {changed && (
        <Field label="Áp dụng cho tour về từ" htmlFor="ratesFrom" error={e.ratesFrom} info="Tính theo ngày tour kết thúc: tour về trước ngày này giữ tỷ lệ cũ. Ngừng hoa hồng của người nghỉ việc: nhập 0 cả ba ô. Sửa tỷ lệ nhập nhầm: chọn lùi ngày. Tour đã Hoàn tất không đổi." className="sm:col-span-2">
          <Input id="ratesFrom" name="ratesFrom" type="date" defaultValue={addDays(todayISO(), 1)} />
        </Field>
      )}
    </>
  );
}

export function UserDialog({ u }: { u?: User }) {
  return (
    <ActionDialog
      trigger={u ? <Button variant="ghost" size="icon" className="size-8" aria-label="Sửa"><Pencil className="size-4" /></Button> : <Button size="sm"><Plus /> Thêm người dùng</Button>}
      title={u ? `Sửa ${u.name}` : "Thêm người dùng"}
      info="Người dùng đăng nhập bằng mật khẩu: sau khi lưu, bấm biểu tượng chìa khoá để tạo mật khẩu tạm."
      action={saveUser.bind(null, u?.id ?? null)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Họ tên *" htmlFor="name" error={e.name}><Input id="name" name="name" defaultValue={u?.name} /></Field>
          <Field label="Tên gửi khách" htmlFor="nickname" info="Nick name khách thấy ở chương trình, voucher, tin nhắn và email. Để trống thì dùng họ tên."><Input id="nickname" name="nickname" defaultValue={u?.nickname} /></Field>
          <Field label="Email *" htmlFor="email" error={e.email}><Input id="email" name="email" type="email" defaultValue={u?.email} /></Field>
          <Field label="Vai trò" htmlFor="role" error={e.role}>
            <NativeSelect id="role" name="role" defaultValue={u?.role ?? "USER"}>
              {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Team (chọn nhiều)" info="Team chỉ để phân nhóm, không cấp quyền (quyền theo Vai trò). Team Ops: có trong danh sách chọn điều hành phụ trách nếu vai trò có quyền điều hành (Điều hành, Ops Manager, Quản lý, Quản trị)">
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
          <RateFields u={u} e={e} />
          <Field label="WhatsApp" htmlFor="whatsapp"><Input id="whatsapp" name="whatsapp" defaultValue={u?.whatsapp} placeholder="+84 9xx xxx xxx" /></Field>
          <Field label="KPI doanh thu / tháng" htmlFor="kpiTarget" error={e.kpiTarget}><Input id="kpiTarget" name="kpiTarget" inputMode="numeric" defaultValue={u?.kpiTarget ?? 120000000} /></Field>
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

/** Mất máy / quên mật khẩu / nghi lộ tài khoản: đặt mật khẩu tạm, hoặc chỉ đăng xuất mọi thiết bị */
export function SignInDialog({ userId, name }: { userId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [temp, setTemp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useRun();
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
        <Button variant="ghost" size="icon" className="size-8" aria-label={`Mật khẩu & thiết bị của ${name}`} title="Mật khẩu & thiết bị">
          <KeyRound className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mật khẩu & thiết bị · {name}</DialogTitle>
          <DialogDescription>
            Cả hai cách đều đăng xuất người này khỏi mọi thiết bị và ngắt kết nối AI. Mật khẩu tạm: mật khẩu cũ hết dùng, phải đổi ở lần đăng nhập đầu.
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
              variant="outline"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await signOutEverywhere(userId);
                  if (r.error) return setError(r.error);
                  toast.success(`Đã đăng xuất ${name} khỏi mọi thiết bị`);
                  setOpen(false);
                })
              }
            >
              Đăng xuất mọi thiết bị
            </Button>
          )}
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
  const [pending, start] = useRun();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8"
      aria-label={`Đăng nhập thay ${name}`}
      title="Đăng nhập thay"
      disabled={pending}
      onClick={() =>
        confirmDialog(`Đăng nhập thay ${name}? Bạn sẽ thấy và thao tác như người này trong 1 giờ; mọi thao tác được ghi nhật ký.`, "Đăng nhập thay").then((ok) => { if (ok) start(async () => {
          const r = await startImpersonation(userId);
          if (r?.error) toast.error(r.error);
        }); })
      }
    >
      <LogIn className="size-4" />
    </Button>
  );
}
