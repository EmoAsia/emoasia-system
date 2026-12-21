import { LogOut, UserRoundCog } from "lucide-react";
import { stopImpersonation } from "@/app/actions/impersonate";
import { Button } from "@/components/ui/button";

/** Thanh cảnh báo luôn hiện khi quản trị đang đăng nhập thay người dùng */
export function ImpersonationBanner({ userName, adminName, expiresAt }: { userName: string; adminName: string; expiresAt: string }) {
  const until = new Date(expiresAt).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });
  return (
    <div role="status" className="fixed inset-x-0 bottom-0 z-50 flex flex-wrap items-center gap-x-3 gap-y-1 bg-amber-500 px-4 py-2 text-sm text-amber-950 shadow-[0_-4px_12px_rgb(0_0_0/0.15)]">
      <UserRoundCog className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        Đang đăng nhập thay <b>{userName}</b> (quản trị: {adminName}) · hết hạn lúc {until}. Mọi thao tác được ghi nhật ký.
      </span>
      <form action={stopImpersonation}>
        <Button type="submit" size="sm" variant="secondary" className="h-7">
          <LogOut /> Thoát
        </Button>
      </form>
    </div>
  );
}
