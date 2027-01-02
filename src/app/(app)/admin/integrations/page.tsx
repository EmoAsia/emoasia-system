import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { encryptionAvailable } from "@/lib/crypto";
import { canSendFrom, emailConfig } from "@/lib/email/config";
import { hasClaudeKey } from "@/lib/ai/scan";
import { aiAssistEnabled, emailSendEnabled, passportScanEnabled } from "@/lib/features";
import { AiModelsForm } from "./ai-models-form";
import { serviceAccountEmail } from "@/lib/google/service-account";
import { sql } from "@/lib/data/sql";
import { after } from "next/server";
import { directoryJobs, runChatDirectory } from "@/lib/integrations/directory";
import { historyJobs, runChatHistory } from "@/lib/integrations/history-job";
import { listChannels } from "@/lib/integrations/store";
import { listPancakeStaff } from "@/lib/integrations/staff";
import { db } from "@/lib/data/repo";
import { isAdmin, isSalesTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { hasTourImageStore, storageUrl } from "@/lib/tour-images";
import { ChannelDialog, IntegrationsPanel } from "./integrations";
import { allTagOptions, pancakeTagMap } from "@/lib/integrations/tags";
import { PancakeStaffPanel, SyncStaffButton } from "./pancake-staff";
import { TagGroupsPanel } from "./tag-groups";
import { EmailTestButton } from "./email-test";

export const metadata = { title: "Tích hợp" };
/** Mở trang là chạy thêm một đợt tải chat cũ (`after`) */
export const maxDuration = 120;

/** Quản trị › Tích hợp: Pancake (sau này OnePay, MISA…) — chỉ Quản trị */
export default async function AdminIntegrationsPage() {
  const user = await requireUser();
  if (!isAdmin(user)) notFound();
  const [channels, { staff, unknownIds }, d, jobs, dirs, tagMap] = await Promise.all([listChannels(), listPancakeStaff(), db(), historyJobs(), directoryJobs(), pancakeTagMap()]);
  if ([...jobs, ...dirs].some((j) => j.status === "RUNNING")) after(() => runChatDirectory().catch(() => 0).then(() => runChatHistory()).catch(() => 0));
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
          <CardContent><IntegrationsPanel channels={channels} jobs={jobs} dirs={dirs} canStoreToken={canStoreToken} /></CardContent>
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
                Ảnh hộ chiếu, vé máy bay được gửi sang Claude API để đọc, app không lưu ảnh. Biến môi trường Vercel: ANTHROPIC_API_KEY (bắt buộc). Model chọn ở thẻ AI bên dưới.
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
              <dt className="text-muted-foreground">Chia sẻ Drive cho</dt>
              <dd className="break-all">{driveEmail ?? "Chưa có service account"}</dd>
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              AI (Claude API)
              <InfoTip>
                Model cho từng tác vụ: đọc hộ chiếu, vé máy bay; nút AI điền, AI soạn tin (Pancake chat), AI lên chương trình, AI tính giá (màn soạn báo giá). Mặc định Haiku (rẻ nhất); Sonnet / Opus chính xác hơn, đắt hơn. Đoạn chat được che email, số điện thoại, số hộ chiếu trước khi gửi; bấm lại khi dữ liệu chưa đổi thì dùng kết quả cũ, không tính tiền; tối đa 100 lần gọi / người / 24 giờ cho mỗi nút (AI soạn tin: 200). Mỗi lần gọi ghi model + số token vào nhật ký. Khoá: biến môi trường Vercel ANTHROPIC_API_KEY. Bật / tắt ở Quản trị › Tính năng.
              </InfoTip>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">Dùng AI</dt>
              <dd>{aiAssistEnabled(d.settings) ? "Bật" : "Tắt"}</dd>
              <dt className="text-muted-foreground">Khoá Claude API</dt>
              <dd>{hasClaudeKey() ? "Có" : "Chưa có"}</dd>
            </dl>
            <div className="mt-4">
              <AiModelsForm models={d.settings.aiModels} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              Kho ảnh tour (Supabase Storage)
              <InfoTip>
                Ảnh sales tải lên hoặc dán vào chương trình tour, thu còn 1600px, ai có link đều xem được. Không chứa hộ chiếu, chứng từ. Biến môi trường Vercel: SUPABASE_SECRET_KEY (Supabase › Project Settings › API Keys › Secret keys). Chưa có khoá thì vẫn dán được link ảnh.
              </InfoTip>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">Trạng thái</dt>
              <dd>{hasTourImageStore() ? "Sẵn sàng" : !storageUrl() ? "Chưa có địa chỉ Supabase" : "Chưa có khoá"}</dd>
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
        <Card>
          <CardHeader>
            <CardTitle>
              Nhóm tag Pancake
              <InfoTip>
                Nhóm chỉ có trong app, dùng cho thanh tag ở khung chat và bộ lọc Pancake Leads; trên Pancake vẫn là các tag rời. Tình trạng, Follow-up, Lost, Chương trình: mỗi khách một tag, gắn tag mới thì app gỡ tag cũ cùng nhóm. Nhãn: gắn được nhiều.
                Tag mới tạo trên Pancake được xếp theo tên (FO…, Lost…, 5D4N…), còn lại vào Nhãn.
              </InfoTip>
            </CardTitle>
          </CardHeader>
          <CardContent><TagGroupsPanel tags={allTagOptions(tagMap)} /></CardContent>
        </Card>
      </PageBody>
    </>
  );
}
