import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { encryptionAvailable } from "@/lib/crypto";
import { canSendFrom, emailConfig } from "@/lib/email/config";
import { hasClaudeKey, scanModel } from "@/lib/ai/scan";
import { aiAssistEnabled, emailSendEnabled, passportScanEnabled } from "@/lib/features";
import { leadAiModel } from "@/lib/ai/lead-fill";
import { quoteAiModel } from "@/lib/ai/quote-plan";
import { serviceAccountEmail } from "@/lib/google/service-account";
import { sql } from "@/lib/data/sql";
import { listChannels } from "@/lib/integrations/store";
import { listPancakeStaff } from "@/lib/integrations/staff";
import { db } from "@/lib/data/repo";
import { isAdmin, isSalesTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { ChannelDialog, IntegrationsPanel } from "./integrations";
import { PancakeStaffPanel, SyncStaffButton } from "./pancake-staff";
import { EmailTestButton } from "./email-test";

export const metadata = { title: "Tích hợp" };

/** Quản trị › Tích hợp: Pancake (sau này OnePay, MISA…) — chỉ Quản trị */
export default async function AdminIntegrationsPage() {
  const user = await requireUser();
  if (!isAdmin(user)) notFound();
  const [channels, { staff, unknownIds }, d] = await Promise.all([listChannels(), listPancakeStaff(), db()]);
  const users = d.users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
  // Sales chưa ghép không thấy hội thoại được gán cho mình ở Pancake Leads
  const mapped = new Set(staff.map((s) => s.userId));
  const missing = d.users.filter((u) => u.role === "SALES" && isSalesTeam(u) && !mapped.has(u.id)).map((u) => u.name);
  const canStoreToken = encryptionAvailable();
  const mail = emailConfig();
  const driveEmail = serviceAccountEmail();
  const mailOn = emailSendEnabled(d.settings);
  const mailStats = await (await sql()).query<{ status: string; n: number }>(
    `SELECT status, count(*)::int AS n FROM app.email_log WHERE created_at > now() - interval '7 days' GROUP BY status`,
  );
  const stat = (k: string) => mailStats.find((x) => x.status === k)?.n ?? 0;
  return (
    <>
      <PageHeader title="Tích hợp" crumbs={[{ href: "/admin/users", label: "Quản trị" }]} />
      <PageBody>
        <Card>
          <CardHeader>
            <CardTitle>Pancake (chat Facebook / Instagram…)<InfoTip>Nối trang trên Pancake để nhận tin nhắn / comment mới qua webhook. Token được mã hoá.</InfoTip></CardTitle>
            <CardAction><ChannelDialog canStoreToken={canStoreToken} /></CardAction>
          </CardHeader>
          <CardContent><IntegrationsPanel channels={channels} canStoreToken={canStoreToken} /></CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              Email (Gmail Workspace)
              <InfoTip>
                Gửi bằng service account có domain-wide delegation, chỉ quyền gmail.send: thư đi từ địa chỉ Gmail công ty của người gửi, nằm trong Sent của họ, khách trả lời về Gmail của họ — app không đọc hộp thư.
                Thư @nhắc tên gửi từ hộp thư chung admin@ của tên miền đầu tiên trong GMAIL_DOMAINS.
                Gửi thật chỉ ở Production khi có GOOGLE_SERVICE_ACCOUNT_JSON và GMAIL_DOMAINS (biến môi trường Vercel); preview / local chỉ ghi lại. Bật / tắt ở Quản trị › Tính năng.
              </InfoTip>
            </CardTitle>
            <CardAction><EmailTestButton disabled={!canSendFrom(user.email, mail)} /></CardAction>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">Tính năng</dt>
              <dd>{mailOn ? "Bật" : "Tắt — nút Email mở ứng dụng email trên máy"}</dd>
              <dt className="text-muted-foreground">Chế độ</dt>
              <dd>{mail.mode === "live" ? "Gửi thật" : <>Chỉ ghi log, không gửi{mail.reason && <span className="text-muted-foreground"> · {mail.reason}</span>}</>}</dd>
              <dt className="text-muted-foreground">Khoá service account</dt>
              <dd>{mail.hasKey ? "Có" : "Chưa có"}</dd>
              <dt className="text-muted-foreground">Tên miền</dt>
              <dd>{mail.domains.length ? mail.domains.join(", ") : "Chưa đặt"}</dd>
              <dt className="text-muted-foreground">7 ngày qua</dt>
              <dd>{stat("SENT")} đã gửi · {stat("LOGGED")} chỉ ghi log · <span className={stat("FAILED") ? "text-destructive" : undefined}>{stat("FAILED")} lỗi</span></dd>
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              Đọc hộ chiếu, vé máy bay (Claude API + Google Drive)
              <InfoTip>
                Ảnh hộ chiếu, vé máy bay được gửi sang Claude API để đọc, app không lưu ảnh. Biến môi trường Vercel: ANTHROPIC_API_KEY (bắt buộc), PASSPORT_MODEL (đổi model).
                Lấy ảnh từ Drive: bật Google Drive API, chia sẻ thư mục gốc chứa các thư mục code tour cho email bên dưới, quyền Người xem. Bật / tắt ở Quản trị › Tính năng.
              </InfoTip>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">Tính năng</dt>
              <dd>{passportScanEnabled(d.settings) ? "Bật" : "Tắt"}</dd>
              <dt className="text-muted-foreground">Khoá Claude API</dt>
              <dd>{hasClaudeKey() ? "Có" : "Chưa có"}</dd>
              <dt className="text-muted-foreground">Model</dt>
              <dd>{scanModel()}</dd>
              <dt className="text-muted-foreground">Chia sẻ Drive cho</dt>
              <dd className="break-all">{driveEmail ?? "Chưa có service account"}</dd>
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              Dùng AI (Claude API)
              <InfoTip>
                Nút Dùng AI ở form tạo request của Pancake chat và ở màn soạn báo giá (tab Chương trình / Tính giá). Đoạn chat được che email, số điện thoại, số hộ chiếu trước khi gửi; bấm lại khi dữ liệu chưa đổi thì dùng kết quả cũ, không tính tiền; tối đa 100 lần gọi / người / 24 giờ cho mỗi nút. Biến môi trường Vercel: ANTHROPIC_API_KEY (dùng chung với Đọc hộ chiếu), LEAD_AI_MODEL, QUOTE_AI_MODEL (đổi model). Bật / tắt ở Quản trị › Tính năng.
              </InfoTip>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">Tính năng</dt>
              <dd>{aiAssistEnabled(d.settings) ? "Bật" : "Tắt"}</dd>
              <dt className="text-muted-foreground">Khoá Claude API</dt>
              <dd>{hasClaudeKey() ? "Có" : "Chưa có"}</dd>
              <dt className="text-muted-foreground">Model chat Pancake</dt>
              <dd>{leadAiModel()}</dd>
              <dt className="text-muted-foreground">Model báo giá</dt>
              <dd>{quoteAiModel()}</dd>
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              Nhân viên Pancake
              <InfoTip>
                Người được gán hội thoại trên Pancake. Ghép với người dùng app để sales thấy hội thoại của mình ở Pancake Leads, hiện đúng tên và chọn sẵn sales khi tạo request từ chat.
                Khi tải danh sách, nhân viên chưa ghép được tự ghép với người dùng trùng tên (bỏ dấu).
              </InfoTip>
            </CardTitle>
            <CardAction><SyncStaffButton disabled={!channels.some((c) => c.hasToken)} /></CardAction>
          </CardHeader>
          <CardContent><PancakeStaffPanel staff={staff} unknownIds={unknownIds} users={users} missing={missing} /></CardContent>
        </Card>
      </PageBody>
    </>
  );
}
