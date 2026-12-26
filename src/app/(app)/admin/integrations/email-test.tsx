"use client";

import { Mail } from "lucide-react";
import { toast } from "sonner";
import { sendTestEmail } from "@/app/actions/email";
import { Button } from "@/components/ui/button";
import { useRun } from "@/components/use-run";

/** Gửi thư thử cho chính mình (Quản trị › Tích hợp › Email) */
export function EmailTestButton({ disabled }: { disabled?: boolean }) {
  const [pending, start] = useRun();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={disabled || pending}
      onClick={() =>
        start(async () => {
          const r = await sendTestEmail();
          if (r.error) toast.error(r.error);
          else toast.success(r.status === "LOGGED" ? "Chế độ thử: đã ghi lại, không gửi" : "Đã gửi — kiểm tra hộp thư của bạn");
        })
      }
    >
      <Mail /> {pending ? "Đang gửi…" : "Gửi thử cho tôi"}
    </Button>
  );
}
