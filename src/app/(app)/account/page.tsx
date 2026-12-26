import { ListBox, Pill, Section } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { ChangePasswordForm } from "@/app/change-password/form";
import { listSessions } from "@/lib/auth/session";
import { deviceName } from "@/lib/domain/device";
import { impersonation, requireUser } from "@/lib/session";
import { SignOutDeviceButton } from "./device-client";

export const metadata = { title: "Mật khẩu & thiết bị" };
export const dynamic = "force-dynamic";

const fmtTs = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const METHOD: Record<string, string> = { password: "Mật khẩu", google: "Google", demo: "Chọn nhanh" };

/** Của riêng mình: thiết bị đang đăng nhập (đăng xuất từ xa) + đổi mật khẩu */
export default async function AccountPage() {
  const user = await requireUser();
  // Đăng nhập thay: không xem / đụng tới phiên thật của người đó
  const imp = !!(await impersonation());
  const devices = imp ? [] : await listSessions(user.id);
  return (
    <>
      <PageHeader title="Mật khẩu & thiết bị" />
      <PageBody>
        {imp && <p className="text-sm text-muted-foreground">Không xem được khi đang đăng nhập thay người dùng.</p>}
        {!imp && (
          <Section
            title="Thiết bị đang đăng nhập"
            count={devices.length}
            info="Không mở app 7 ngày, hoặc đủ 14 ngày từ lúc đăng nhập, thì thiết bị tự đăng xuất. Thấy thiết bị lạ: đăng xuất nó rồi đổi mật khẩu, báo Quản trị."
            action={devices.length > 1 && <SignOutDeviceButton label="Đăng xuất thiết bị khác" />}
          >
            <ListBox className="divide-y">
              {devices.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-medium">{deviceName(s.userAgent)}{s.current && <Pill tone="green">Thiết bị này</Pill>}</div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      Dùng lần cuối {fmtTs.format(new Date(s.lastSeenAt))} · Đăng nhập {fmtTs.format(new Date(s.createdAt))} bằng {METHOD[s.method] ?? s.method}{s.ip ? ` · ${s.ip}` : ""}
                    </div>
                  </div>
                  {!s.current && <SignOutDeviceButton id={s.id} label="Đăng xuất" />}
                </div>
              ))}
            </ListBox>
          </Section>
        )}
        {!imp && user.hasPassword && user.loginMethods.includes("password") && (
          <Section title="Đổi mật khẩu" info="Đổi xong thì mọi thiết bị khác bị đăng xuất và kết nối AI bị ngắt; nối lại ở Kết nối AI.">
            <div className="max-w-md rounded-xl border bg-card p-4"><ChangePasswordForm /></div>
          </Section>
        )}
      </PageBody>
    </>
  );
}
