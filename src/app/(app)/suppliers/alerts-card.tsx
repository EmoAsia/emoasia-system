import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ALERT_KIND_LABEL, groupAlerts, type SupplierAlert, type SupplierAlertKind } from "@/lib/domain/supplier-alerts";

const TONE: Record<SupplierAlertKind, "amber" | "red" | "violet" | "blue"> = {
  contract_expiring: "amber", contract_expired: "red", price_expiring: "amber", price_after_contract: "red",
  missing_info: "blue", unverified_bank: "red", option_review: "violet",
};
/** Tab hồ sơ NCC nơi xử lý */
const TAB: Record<SupplierAlertKind, string> = {
  contract_expiring: "contracts", contract_expired: "contracts", price_expiring: "services", price_after_contract: "services",
  missing_info: "info", unverified_bank: "info", option_review: "services",
};

/** Mục "Cần xử lý" ở /suppliers (D22 GĐ4): gom cảnh báo theo NCC */
export function SupplierAlertsCard({ alerts, names, limit = 12 }: { alerts: SupplierAlert[]; names: Map<string, string>; limit?: number }) {
  if (!alerts.length) return null;
  const groups = groupAlerts(alerts);
  const counts = new Map<SupplierAlertKind, number>();
  for (const a of alerts) counts.set(a.kind, (counts.get(a.kind) ?? 0) + 1);
  const row = (g: (typeof groups)[number]) => (
    <li key={g.supplierId ?? "_"} className="grid gap-1 py-2 sm:grid-cols-[14rem_1fr]">
      <div className="font-medium">
        {g.supplierId ? <Link href={`/suppliers/${g.supplierId}`} className="hover:underline">{names.get(g.supplierId) ?? "NCC"}</Link> : <span>Dịch vụ chưa gắn NCC</span>}
      </div>
      <ul className="space-y-1">
        {g.alerts.map((a, i) => {
          const href = a.kind === "option_review" || (a.productId && !g.supplierId) ? `/catalog/${a.productId}` : `/suppliers/${g.supplierId}?tab=${TAB[a.kind]}`;
          return (
            <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
              <ToneBadge t={TONE[a.kind]}>{ALERT_KIND_LABEL[a.kind]}</ToneBadge>
              <Link href={href} className="min-w-0 break-words hover:underline">{a.text}</Link>
            </li>
          );
        })}
      </ul>
    </li>
  );
  return (
    <Card id="can-xu-ly">
      <CardHeader>
        <CardTitle className="text-base">
          Cần xử lý ({groups.length} NCC)
          <InfoTip>Hợp đồng hết hạn trong 60 ngày chưa có hợp đồng gia hạn; giá hết hạn trong 30 ngày chưa có giá kỳ sau; giá có hiệu lực quá ngày hết hạn hợp đồng; NCC đang dùng (có dịch vụ 90 ngày gần đây hoặc còn nợ) thiếu liên hệ / điều khoản / TK ngân hàng; NCC còn nợ mà TK trả tiền chưa xác minh; lựa chọn tạo nhanh từ báo giá chờ rà.</InfoTip>
        </CardTitle>
        <div className="flex flex-wrap gap-1.5 pt-1">
          {[...counts.entries()].map(([k, n]) => <ToneBadge key={k} t={TONE[k]}>{ALERT_KIND_LABEL[k]}: {n}</ToneBadge>)}
        </div>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">{groups.slice(0, limit).map(row)}</ul>
        {groups.length > limit && (
          <details className="mt-1">
            <summary className="cursor-pointer text-sm text-muted-foreground">Xem thêm {groups.length - limit} NCC</summary>
            <ul className="divide-y">{groups.slice(limit).map(row)}</ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
