import Link from "next/link";
import { Plus } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { Pill } from "@/components/lean";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/data/repo";
import { tariffDetail, transportData } from "@/lib/data/transport";
import { REGION_LABEL } from "@/lib/domain/catalog";
import { todayISO } from "@/lib/domain/dates";
import { supplierStatus, supplierTypes } from "@/lib/domain/suppliers";
import { routeTolls, tariffHref } from "@/lib/domain/transport";
import type { User } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { canEditSupplierRates } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { TariffGrid } from "./tariff-grid";
import { CopyTariffDialog, TariffDialog } from "./transport-client";

const dmy = (d: string) => d.split("-").reverse().join("/");
const incl = (v?: boolean) => (v === undefined || v === null ? "chưa rõ" : v ? "đã gồm" : "chưa gồm");

/**
 * Tab "Biểu giá xe" ở hồ sơ nhà xe (docs/TRANSPORT.md): các biểu giá của NCC + lưới đơn giá/km, km riêng, giá trọn của biểu giá đang chọn.
 * Lưu là giá dịch vụ xe trong danh mục tính lại ngay.
 */
export async function SupplierTariffsPanel({ user, supplierId, tariffId }: { user: User; supplierId: string; tariffId?: string }) {
  const [{ vehicles, routes, tariffs, segments, routeTolls: rtolls }, d] = await Promise.all([transportData(), db()]);
  const own = tariffs.filter((x) => x.supplierId === supplierId);
  const now = todayISO(), t = own.find((x) => x.id === tariffId) ?? own.find((x) => x.active && x.validFrom <= now && x.validTo >= now) ?? own.find((x) => x.active) ?? own[0];
  const detail = t ? await tariffDetail(t.id) : undefined;
  const edit = canEditSupplierRates(user);
  const today = todayISO();
  const tollOf = routeTolls(segments, rtolls);
  const supplierOpts = d.suppliers
    .filter((s) => s.id === supplierId || (supplierStatus(s) !== "BLOCKED" && supplierStatus(s) !== "INACTIVE"))
    .map((s) => ({ id: s.id, label: `${s.name} · ${s.code}`, transport: supplierTypes(s).includes("TRANSPORT") }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const fees = t ? [
    t.overnightFee ? `Lưu đêm ${money(t.overnightFee)}/đêm` : "",
    t.overtimeFeeHour ? `Ngoài giờ ${money(t.overtimeFeeHour)}/giờ` : "",
    t.nightFee ? `Đón / tiễn đêm ${money(t.nightFee)}` : "",
    t.holidayPct ? `Lễ tết +${t.holidayPct}%` : "",
    t.mountainPct ? `Miền núi +${t.mountainPct}%` : "",
  ].filter(Boolean) : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {own.map((x) => (
          <Link key={x.id} href={tariffHref(supplierId, x.id)} scroll={false}
            className={cn("rounded-full border px-3 py-1 text-sm", x.id === t?.id ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted", !x.active && "opacity-60")}>
            {x.name} · {dmy(x.validFrom)} – {dmy(x.validTo)}
          </Link>
        ))}
        <span className="text-sm text-muted-foreground">
          <InfoTip>Mỗi biểu giá là bảng giá của nhà xe trong 1 thời kỳ, 1 miền. Nhập đơn giá/km cho từng loại xe (nhà xe tính theo km), km riêng của nhà xe cho tuyến (trống = km chuẩn) và giá trọn cho tuyến × loại xe (ưu tiên hơn km). Ô giá trọn để trống hiện giá tính theo km (mờ). Lưu là giá dịch vụ xe trong danh mục cập nhật ngay. Tuyến sửa ở Dịch vụ & giá › Xe; cao tốc, ngày lễ, so giá ở Nhà cung cấp › Nhà xe.</InfoTip>
        </span>
        <div className="ml-auto flex gap-2">
          {tariffs.some((x) => x.active && x.validTo >= today) && <Button asChild variant="outline" size="sm"><Link href="/suppliers?tab=transport&sub=compare">So với định mức</Link></Button>}
          {edit && <TariffDialog suppliers={supplierOpts} supplierId={supplierId} trigger={<Button size="sm"><Plus /> Thêm biểu giá</Button>} />}
        </div>
      </div>
      {!t ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">Nhà xe chưa có biểu giá.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border bg-card px-4 py-3 text-sm">
            <span className="font-medium">{t.name}</span>
            <span>{t.region ? REGION_LABEL[t.region] : "Mọi miền"}</span>
            <span>{dmy(t.validFrom)} – {dmy(t.validTo)}</span>
            {t.preferred && t.active && <Pill tone="green">Nhà xe ưu tiên của miền</Pill>}
            {!t.active && <Pill>Ngưng</Pill>}
            {t.active && t.validTo < today && <Pill tone="amber">Hết hạn</Pill>}
            <span className="text-muted-foreground">VAT {incl(t.vatIncluded)} · cao tốc {incl(t.tollIncluded)} · lưu đêm {incl(t.overnightIncluded)}</span>
            {fees.length > 0 && <span className="text-muted-foreground">{fees.join(" · ")}</span>}
            {edit && <span className="ml-auto flex flex-wrap gap-2"><CopyTariffDialog key={t.id} t={t} /><TariffDialog t={t} suppliers={supplierOpts} /></span>}
          </div>
          {t.note && <p className="whitespace-pre-line rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">{t.note}</p>}
          <TariffGrid
            key={t.id}
            tariff={{ id: t.id, region: t.region ?? null, updatedAt: t.updatedAt, tollIncluded: t.tollIncluded, overnightIncluded: t.overnightIncluded, overnightFee: t.overnightFee, mountainPct: t.mountainPct }}
            vehicles={vehicles.filter((v) => v.active).map((v) => ({ id: v.id, name: v.name, seats: v.seats }))}
            routes={routes.filter((r) => r.active).map((r) => ({ id: r.id, code: r.code, name: r.name, region: r.region ?? null, km: r.km ?? null, mountain: !!r.mountain, kind: r.kind, days: r.days ?? null, toll: [tollOf(r.id, 4), tollOf(r.id, 16), tollOf(r.id, 45)] as [number, number, number] }))}
            rates={detail!.rates}
            kms={detail!.kms}
            prices={detail!.prices}
            edit={edit}
          />
        </>
      )}
    </div>
  );
}
