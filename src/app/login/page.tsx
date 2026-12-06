import { AlertCircle, Plane } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { redirect } from "next/navigation";
import { googleEnabled } from "@/lib/auth/google";
import { db } from "@/lib/data/repo";
import { ROLE_LABEL } from "@/lib/domain/labels";
import { currentUser } from "@/lib/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { demoLoginEnabled, signInAs } from "../actions/session";
import { PasswordForm } from "./password-form";

export const metadata = { title: "Đăng nhập" };
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  not_allowed: "Tài khoản Google này chưa được cấp quyền vào hệ thống. Liên hệ quản trị để được thêm.",
  google_not_configured: "Đăng nhập Google chưa được cấu hình.",
  google_cancelled: "Đã huỷ đăng nhập Google.",
  google_state: "Phiên đăng nhập Google hết hạn, vui lòng thử lại.",
  google_token: "Không xác thực được với Google, vui lòng thử lại.",
  google_unverified: "Email Google chưa được xác minh.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentUser()) redirect("/");
  const { error } = await searchParams;
  const demo = await demoLoginEnabled();
  const users = demo ? (await db()).users.filter((u) => u.active) : [];
  const google = googleEnabled();
  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center justify-center gap-2 text-xl font-semibold">
          <span className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Plane className="size-5" />
          </span>
          EmoAsia System
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Đăng nhập</CardTitle>
            <CardDescription>Dùng tài khoản Google Workspace, hoặc email và mật khẩu được cấp.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {error && ERRORS[error] && (
              <Alert variant="destructive">
                <AlertCircle />
                <AlertDescription>{ERRORS[error]}</AlertDescription>
              </Alert>
            )}
            {google ? (
              <Button variant="outline" className="w-full" asChild>
                <a href="/api/auth/google">
                  <GoogleIcon /> Đăng nhập bằng Google Workspace
                </a>
              </Button>
            ) : (
              <Button variant="outline" className="w-full" disabled title="Chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET">
                <GoogleIcon /> Đăng nhập bằng Google (chưa cấu hình)
              </Button>
            )}
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <Separator className="flex-1" /> hoặc <Separator className="flex-1" />
            </div>
            <PasswordForm />
          </CardContent>
        </Card>

        {demo && (
          <Card className="border-dashed">
            <CardHeader>
              <CardTitle className="text-sm">Bản demo — chọn nhanh vai trò<InfoTip>Chỉ hiện khi bật chế độ demo (DEMO_LOGIN=1 hoặc chạy local).</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="grid gap-1.5">
              {users.map((u) => (
                <form key={u.id} action={signInAs.bind(null, u.id)}>
                  <Button type="submit" variant="ghost" className="h-auto w-full justify-between py-2">
                    <span className="text-left">
                      <span className="block text-sm font-medium">{u.name}</span>
                      <span className="block text-xs text-muted-foreground">{u.email}</span>
                    </span>
                    <Badge variant="secondary">{ROLE_LABEL[u.role]}</Badge>
                  </Button>
                </form>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.77.42 3.45 1.18 4.94l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
    </svg>
  );
}
