"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createContract } from "@/app/actions/hr-contracts";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Pill, pillCls, type PillTone } from "@/components/lean";
import { fmtDate } from "@/lib/domain/dates";
import {
  CONTRACT_KINDS, CONTRACT_KIND_LABEL, CONTRACT_STATUS_LABEL, MAX_FIXED_TERMS, contractPeriod, defaultTemplate, fixedTerms, isAnnex, lastLabor, nextKind,
  type ContractAlert, type ContractRow, type ContractTemplate, type Drift,
} from "@/lib/hr/contract";
import type { Employee } from "@/lib/hr/domain";
import { CONTRACT_TONE, TermFields } from "../contracts/contract-client";

/** Cột Hợp đồng của danh sách nhân viên: tình trạng hiện tại, bấm để xem các hợp đồng và lập bản mới */
export function ContractsDialog({ employee: e, contracts, templates, alert, drift, salaryFrom, today, edit, working, defaultOpen }: {
  employee: Pick<Employee, "id" | "fullName" | "department" | "startDate" | "probationEnd" | "kpiEligible">;
  contracts: ContractRow[];
  templates: ContractTemplate[];
  alert?: ContractAlert;
  drift: Drift[];
  salaryFrom?: string;
  today: string;
  /** Được lập hợp đồng (không phải của chính mình) */
  edit: boolean;
  working: boolean;
  defaultOpen: boolean;
}) {
  const router = useRouter();
  const kinds = CONTRACT_KINDS.filter((k) => templates.some((t) => t.kind === k)), want = nextKind(e, contracts, today, drift);
  const [templateId, setTemplateId] = useState(defaultTemplate(templates, want, e.department)?.id ?? templates[0]?.id ?? "");
  const kind = templates.find((t) => t.id === templateId)?.kind;
  const labor = lastLabor(contracts, e.id), probation = contracts.find((c) => c.kind === "PROBATION" && c.status === "SIGNED"), main = labor ?? probation, draft = contracts.find((c) => c.status === "DRAFT");
  const [tone, label]: [PillTone, string] = alert ? [alert.kind === "EXPIRED" ? "red" : "amber", alert.text]
    : drift.length ? ["amber", "Khác hồ sơ"]
    : main ? ["gray", main.kind === "PROBATION" ? `Thử việc ${contractPeriod(main).toLowerCase()}` : contractPeriod(main)]
    : draft ? ["amber", "Nháp"] : ["gray", "Chưa có"];
  const thirdTerm = kind === "LABOR" && fixedTerms(contracts, e.id) >= MAX_FIXED_TERMS;
  const open = <button type="button" className={`${pillCls(tone)} cursor-pointer hover:brightness-95`} aria-label={`Hợp đồng của ${e.fullName}: ${label}`}>{label}</button>;
  return (
    <ActionDialog
      trigger={open} title={`Hợp đồng · ${e.fullName}`} submitLabel="Lập hợp đồng" successMessage="Đã lập bản nháp" className="sm:max-w-xl" formClassName="sm:grid-cols-2" defaultOpen={defaultOpen}
      action={async (st, form) => { const r = await createContract(e.id, st, form); if (r.ok && r.id) router.push(`/hr/contracts/${r.id}`); return r; }}
    >
      {(err) => (
        <>
          {contracts.length > 0 && (
            <ul className="col-span-full divide-y rounded-md border text-sm">
              {contracts.map((c) => (
                <li key={c.id}>
                  <Link href={`/hr/contracts/${c.id}`} className="flex items-center gap-3 px-3 py-2 hover:bg-muted">
                    <span className="min-w-0 flex-1"><b className="font-medium">{CONTRACT_KIND_LABEL[c.kind]}</b><span className="block text-xs text-muted-foreground">{c.number}{c.signedOn ? ` · ký ${fmtDate(c.signedOn)}` : ""}{c.startDate && contractPeriod(c) ? ` · ${contractPeriod(c).toLowerCase()}` : ""}</span></span>
                    <Pill tone={CONTRACT_TONE[c.status]}>{CONTRACT_STATUS_LABEL[c.status]}</Pill>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {drift.length > 0 && (
            <div className="col-span-full rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <b className="font-medium">Hồ sơ khác hợp đồng đã ký, cần lập phụ lục</b>
              {drift.map((d) => <p key={d.key}>{d.label}: {d.from} → {d.to}</p>)}
            </div>
          )}
          {!edit ? <p className="col-span-full text-sm text-muted-foreground">Hợp đồng của chính bạn do Quản trị lập.</p> : (
            <>
              <Field label="Mẫu" htmlFor="cd-template" error={err.templateId} className="col-span-full">
                <NativeSelect id="cd-template" name="templateId" value={templateId} onChange={(x) => setTemplateId(x.target.value)}>
                  {kinds.map((k) => <optgroup key={k} label={CONTRACT_KIND_LABEL[k]}>{templates.filter((t) => t.kind === k).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}
                </NativeSelect>
              </Field>
              {kind && <TermFields key={kind} kind={kind} err={err} term={{ employee: e, previousEnd: labor?.endDate, parentStart: labor?.startDate, salaryFrom }} />}
              {thirdTerm && <p className="col-span-full text-sm text-amber-700">Đã ký {fixedTerms(contracts, e.id)} lần xác định thời hạn: lần này phải ký không xác định thời hạn (Điều 20 Bộ luật Lao động).</p>}
              {kind && isAnnex(kind) && !contracts.some((c) => c.kind === "LABOR" && c.status !== "CANCELLED") && <p className="col-span-full text-sm text-amber-700">Chưa có hợp đồng lao động trong app: số hợp đồng chính để trống, điền sau.</p>}
              {!working && <p className="col-span-full text-sm text-amber-700">Nhân viên đã nghỉ việc.</p>}
            </>
          )}
        </>
      )}
    </ActionDialog>
  );
}
