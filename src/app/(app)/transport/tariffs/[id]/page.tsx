import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { Pill } from "@/components/lean";
import { db } from "@/lib/data/repo";
import { tariffDetail, transportData } from "@/lib/data/transport";
import { REGION_LABEL } from "@/lib/domain/catalog";
import { todayISO } from "@/lib/domain/dates";
import { supplierStatus, supplierTypes } from "@/lib/domain/suppliers";
import { money } from "@/lib/format";
import { routeTolls } from "@/lib/domain/transport";
import { canEditSupplierRates, canViewTransport } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { TariffDialog } from "../../transport-client";
import { TariffGrid } from "./tariff-grid";

export const metadata = { title: "Biểu giá nhà xe" };
export const dynamic = "force-dynamic";

const dmy = (d: string) => d.split("-").reverse().join("/");
const incl = (v?: boolean) => (v === undefined || v === null ? "chưa rõ" : v ? "đã gồm" : "chưa gồm");

export default async function TariffPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canViewTransport(user)) notFound();
  const { id } = await params;
  const [{ vehicles, routes, tariffs, segments, routeTolls: rtolls }, detail, d] = await Promise.all([transportData(), tariffDetail(id), db()]);
  const t = tariffs.find((x) => x.id === id);
  if (!t) notFound();
  const tollOf = routeTolls(segments, rtolls);
  const edit = canEditSupplierRates(user);
  const supplierOpts = d.suppliers.filter((s) => s.id === t.supplierId || (supplierStatus(s) !== "BLOCKED" && supplierStatus(s) !== "INACTIVE")).map((s) => ({ id: s.id, label: `${s.name} · ${s.code}`, transport: supplierTypes(s).includes("TRANSPORT") })).sort((a, b) => a.label.localeCompare(b.label));
  const fees = [
    t.overnightFee ? `Lưu đêm ${money(t.overnightFee)}/đêm` : "",
    t.overtimeFeeHour ? `Ngoài giờ ${money(t.overtimeFeeHour)}/giờ` : "",
    t.nightFee ? `Đón / tiễn đêm ${money(t.nightFee)}` : "",
    t.holidayPct ? `Lễ tết +${t.holidayPct}%` : "",
    t.mountainPct ? `Miền núi +${t.mountainPct}%` : "",
  ].filter(Boolean);
  return (
    <>
      <PageHeader
        title={t.supplierName}
        crumbs={[{ href: "/transport?tab=tariffs", label: "Xe & tuyến" }]}
        info="Nhập đơn giá/km cho từng loại xe (nhà xe tính theo km), km riêng của nhà xe cho tuyến (trống = km chuẩn) và giá trọn cho tuyến × loại xe (ưu tiên hơn km). Ô giá trọn để trống hiện giá tính theo km màu xám. Lưu là giá danh mục cập nhật ngay."
        actions={edit && <TariffDialog t={t} suppliers={supplierOpts} />}
      />
      <PageBody>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border bg-card px-4 py-3 text-sm">
          <span className="font-medium">{t.name}</span>
          <span>{t.region ? REGION_LABEL[t.region] : "Mọi miền"}</span>
          <span>{dmy(t.validFrom)} – {dmy(t.validTo)}</span>
          {t.preferred && t.active && <Pill tone="green">Nhà xe ưu tiên của miền</Pill>}
          {!t.active && <Pill>Ngưng</Pill>}
          {t.active && t.validTo < todayISO() && <Pill tone="amber">Hết hạn</Pill>}
          <span className="text-muted-foreground">VAT {incl(t.vatIncluded)} · cao tốc {incl(t.tollIncluded)} · lưu đêm {incl(t.overnightIncluded)}</span>
          {fees.length > 0 && <span className="text-muted-foreground">{fees.join(" · ")}</span>}
          <Link href={`/suppliers/${t.supplierId}`} className="ml-auto text-primary hover:underline">Hồ sơ NCC</Link>
        </div>
        {t.note && <p className="whitespace-pre-line rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">{t.note}</p>}
        <TariffGrid
          tariff={{ id: t.id, region: t.region ?? null, updatedAt: t.updatedAt, tollIncluded: t.tollIncluded, overnightIncluded: t.overnightIncluded, overnightFee: t.overnightFee, mountainPct: t.mountainPct }}
          vehicles={vehicles.filter((v) => v.active).map((v) => ({ id: v.id, name: v.name, seats: v.seats }))}
          routes={routes.filter((r) => r.active).map((r) => ({ id: r.id, code: r.code, name: r.name, region: r.region ?? null, km: r.km ?? null, mountain: !!r.mountain, kind: r.kind, days: r.days ?? null, toll: [tollOf(r.id, 4), tollOf(r.id, 16), tollOf(r.id, 45)] as [number, number, number] }))}
          rates={detail.rates}
          kms={detail.kms}
          prices={detail.prices}
          edit={edit}
        />
      </PageBody>
    </>
  );
}
