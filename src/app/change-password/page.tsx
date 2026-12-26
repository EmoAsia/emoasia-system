import { KeyRound } from "lucide-react";
import { redirect } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/session";
import { ChangePasswordForm } from "./form";

export const metadata = { title: "Đổi mật khẩu" };
export const dynamic = "force-dynamic";

export default async function ChangePasswordPage() {
  const user = await requireUser({ allowMustChange: true });
  if (!user.mustChangePassword) redirect("/account");
  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><KeyRound className="size-5" /> Đổi mật khẩu</CardTitle>
          <CardDescription>
            Bạn đang dùng mật khẩu tạm. Vui lòng đặt mật khẩu mới để tiếp tục.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm />
        </CardContent>
      </Card>
    </div>
  );
}
