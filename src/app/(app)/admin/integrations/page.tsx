import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { encryptionAvailable } from "@/lib/crypto";
import { listChannels } from "@/lib/integrations/store";
import { listPancakeStaff } from "@/lib/integrations/staff";
import { db } from "@/lib/data/repo";
import { isAdmin } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { ChannelDialog, IntegrationsPanel } from "./integrations";
import { PancakeStaffPanel, SyncStaffButton } from "./pancake-staff";

export const metadata = { title: "Tích hợp" };

/** Quản trị › Tích hợp: Pancake (sau này OnePay, MISA…) — chỉ Quản trị */
export default async function AdminIntegrationsPage() {
  const user = await requireUser();
  if (!isAdmin(user)) notFound();
  const [channels, { staff, unknownIds }, d] = await Promise.all([listChannels(), listPancakeStaff(), db()]);
  const users = d.users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const canStoreToken = encryptionAvailable();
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
              Nhân viên Pancake
              <InfoTip>
                Người được gán hội thoại trên Pancake. Ghép với người dùng app để hiện đúng tên ở Lead / Chat và chọn sẵn sales khi tạo request từ chat.
                Khi tải danh sách, nhân viên chưa ghép được tự ghép với người dùng trùng tên (bỏ dấu).
              </InfoTip>
            </CardTitle>
            <CardAction><SyncStaffButton disabled={!channels.some((c) => c.hasToken)} /></CardAction>
          </CardHeader>
          <CardContent><PancakeStaffPanel staff={staff} unknownIds={unknownIds} users={users} /></CardContent>
        </Card>
      </PageBody>
    </>
  );
}
