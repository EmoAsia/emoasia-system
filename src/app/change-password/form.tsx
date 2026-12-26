"use client";

import { useActionState } from "react";
import { changePassword, type ChangePasswordState } from "@/app/actions/session";
import { Field } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState<ChangePasswordState, FormData>(changePassword, {});
  const e = state.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-4">
      <Field label="Mật khẩu hiện tại" htmlFor="current" error={e.current}>
        <Input id="current" name="current" type="password" autoComplete="current-password" required />
      </Field>
      <Field label="Mật khẩu mới" htmlFor="next" error={e.next} info="Ít nhất 10 ký tự, có cả chữ và số">
        <Input id="next" name="next" type="password" autoComplete="new-password" required />
      </Field>
      <Field label="Nhập lại mật khẩu mới" htmlFor="confirm" error={e.confirm}>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
      </Field>
      <Label className="font-normal"><input type="checkbox" name="revokeAi" defaultChecked /> Ngắt cả kết nối AI</Label>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Đang lưu…" : "Đổi mật khẩu"}
      </Button>
    </form>
  );
}
