"use client";

import { startTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SESSION_EXPIRED } from "@/lib/auth/expired";

/** Nội dung trang lỗi: trong khung app ((app)/error.tsx) và ngoài khung (app/error.tsx, vd. không kết nối được cơ sở dữ liệu) */
export function ErrorScreen({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  useEffect(() => { console.error(error); }, [error]);
  const expired = error.digest === SESSION_EXPIRED || error.message === SESSION_EXPIRED;
  return (
    <main className="mx-auto w-full max-w-md space-y-4 px-4 py-20 text-center">
      <h1 className="text-lg font-semibold">{expired ? "Hết phiên đăng nhập" : "Không tải được trang"}</h1>
      <p className="text-sm text-muted-foreground">
        {expired ? "Đăng nhập lại để tiếp tục." : "Mất kết nối, app vừa cập nhật hoặc hệ thống gặp lỗi. Việc vừa làm có thể chưa được lưu, mở lại để kiểm tra."}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {expired
          ? <Button asChild><a href="/login">Đăng nhập</a></Button>
          : <Button onClick={() => startTransition(() => { router.refresh(); reset(); })}>Thử lại</Button>}
        {!expired && <Button variant="outline" onClick={() => window.location.reload()}>Tải lại trang</Button>}
        {!expired && <Button variant="outline" asChild><a href="/">Dashboard</a></Button>}
      </div>
      {error.digest && !expired && <p className="text-xs text-muted-foreground">Mã lỗi {error.digest}</p>}
    </main>
  );
}
