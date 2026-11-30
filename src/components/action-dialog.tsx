"use client";

import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type ActionState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean };

/**
 * Dialog chứa form gửi server action. Đóng + toast khi action trả { ok: true }.
 * `children` nhận fieldErrors để hiển thị lỗi từng trường.
 */
export function ActionDialog({
  trigger,
  title,
  description,
  action,
  submitLabel = "Lưu",
  successMessage = "Đã lưu",
  className,
  formClassName,
  children,
}: {
  trigger: React.ReactNode;
  title: string;
  description?: string;
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel?: string;
  successMessage?: string;
  className?: string;
  formClassName?: string;
  children: (errors: Record<string, string>) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setKey((k) => k + 1);
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className={cn("max-h-[90svh] overflow-y-auto", className)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <InnerForm
          key={key}
          action={action}
          submitLabel={submitLabel}
          onDone={() => {
            setOpen(false);
            toast.success(successMessage);
          }}
          className={formClassName}
        >
          {children}
        </InnerForm>
      </DialogContent>
    </Dialog>
  );
}

function InnerForm({
  action,
  submitLabel,
  onDone,
  className,
  children,
}: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel: string;
  onDone: () => void;
  className?: string;
  children: (errors: Record<string, string>) => React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  useEffect(() => {
    if (state.ok) onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <form action={formAction} className={cn("grid gap-4", className)}>
      {children(state.fieldErrors ?? {})}
      {state.error && (
        <Alert variant="destructive" className="col-span-full">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      <DialogFooter className="col-span-full">
        <Button type="submit" disabled={pending}>
          {pending ? "Đang lưu…" : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Form nhỏ inline (không dialog) — reset sau khi lưu thành công */
export function InlineActionForm({
  action,
  submitLabel = "Lưu",
  successMessage = "Đã lưu",
  className,
  children,
}: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel?: string;
  successMessage?: string;
  className?: string;
  children: (errors: Record<string, string>) => React.ReactNode;
}) {
  const [key, setKey] = useState(0);
  return (
    <InlineInner
      key={key}
      action={action}
      submitLabel={submitLabel}
      className={className}
      onDone={() => {
        toast.success(successMessage);
        setKey((k) => k + 1);
      }}
    >
      {children}
    </InlineInner>
  );
}

function InlineInner({
  action,
  submitLabel,
  className,
  onDone,
  children,
}: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel: string;
  className?: string;
  onDone: () => void;
  children: (errors: Record<string, string>) => React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  useEffect(() => {
    if (state.ok) onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <form action={formAction} className={cn("grid gap-3", className)}>
      {children(state.fieldErrors ?? {})}
      {state.error && (
        <Alert variant="destructive" className="col-span-full">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      <div className="col-span-full flex justify-end">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Đang lưu…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
