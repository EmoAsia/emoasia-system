import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { encryptionAvailable } from "@/lib/crypto";
import { listChannels } from "@/lib/integrations/store";
import { canAdministerSystem } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { ChannelDialog, IntegrationsPanel } from "./integrations";

export const metadata = { title: "Tích hợp" };

/** Quản trị › Tích hợp: Pancake (sau này OnePay, MISA…) — chỉ Quản trị */
export default async function AdminIntegrationsPage() {
  const user = await requireUser();
  if (!canAdministerSystem(user)) notFound();
  const channels = await listChannels();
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
      </PageBody>
    </>
  );
}
