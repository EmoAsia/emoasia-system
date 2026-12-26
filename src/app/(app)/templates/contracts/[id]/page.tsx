import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { Pill } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { ParamFilter } from "@/components/param-filter";
import { todayISO } from "@/lib/domain/dates";
import { canManageHR } from "@/lib/hr/access";
import { CONTRACT_KIND_LABEL, CONTRACT_SUFFIX, isAnnex, lastLabor } from "@/lib/hr/contract";
import { contractLists, valuesFor } from "@/lib/hr/contract-data";
import { isEmployed } from "@/lib/hr/domain";
import { hrData, hrSql } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { ContractTemplateDialog, TemplateEditor } from "../../contract-templates";

export const metadata: Metadata = { title: "Mẫu hợp đồng" };

/** Mẫu hợp đồng (Quản lý, Quản trị). `?e=` = xem thử với một nhân viên thật */
export default async function ContractTemplatePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string }> }) {
  const user = await requireUser();
  if (!canManageHR(user)) notFound();
  const [{ id }, { e: pick }, { templates, contracts }, { employees }] = await Promise.all([params, searchParams, contractLists(), hrData()]);
  const t = templates.find((x) => x.id === id);
  if (!t) notFound();
  const today = todayISO(), e = employees.find((x) => x.id === pick);
  const values = e ? (await valuesFor((await hrSql()).query, e, { kind: t.kind, number: `01/${today.slice(0, 4)}/${CONTRACT_SUFFIX[t.kind]}`, docDate: today, termMonths: t.kind === "LABOR" ? 12 : undefined, parentId: isAnnex(t.kind) ? lastLabor(contracts, e.id)?.id : undefined })).auto : {};
  const drafts = contracts.filter((c) => c.templateId === t.id && c.status === "DRAFT").length;
  return (
    <>
      <PageHeader title={t.name} crumbs={[{ href: "/templates?tab=contracts", label: "Mẫu nội dung" }]} actions={<ContractTemplateDialog t={{ id: t.id, name: t.name, kind: t.kind, departments: t.departments, active: t.active, sort: t.sort }} />} />
      <PageBody>
        <div className="mx-auto flex w-full max-w-[210mm] flex-wrap items-center gap-2 text-sm">
          <Pill tone="blue">{CONTRACT_KIND_LABEL[t.kind]}</Pill>
          {!t.active && <Pill>Ngừng dùng</Pill>}
          {drafts > 0 && <span className="text-muted-foreground">{drafts} bản nháp đang theo mẫu này</span>}
          <InfoTip>Chữ nền xanh là biến, tự điền theo từng người. Sửa mẫu thì hợp đồng nháp đổi theo, trừ chỗ đã sửa riêng; hợp đồng đã ký giữ nguyên.</InfoTip>
          <span className="ml-auto"><ParamFilter param="e" label="Xem với nhân viên" all="Xem với nhân viên…" value={e?.id ?? ""} options={employees.filter((x) => isEmployed(x, today)).sort((a, b) => a.fullName.localeCompare(b.fullName)).map((x) => ({ value: x.id, label: x.fullName }))} /></span>
        </div>
        <TemplateEditor id={t.id} sections={t.sections} values={values} />
      </PageBody>
    </>
  );
}
