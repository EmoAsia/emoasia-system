import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { PageBody, PageHeader } from "@/components/page-header";
import { todayISO } from "@/lib/domain/dates";
import { canEditPay } from "@/lib/hr/access";
import { monthRange, shiftMonth } from "@/lib/hr/calendar";
import { CONTRACT_KIND_LABEL, contractDrift, isAnnex, lastLabor } from "@/lib/hr/contract";
import { contractFor, contractLists } from "@/lib/hr/contract-data";
import { isEmployed } from "@/lib/hr/domain";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { ContractActions, ContractEditor, SignedContract } from "../contract-client";

const load = cache(async (id: string) => { const user = await requireUser(), v = await contractFor(user, id); return v && { ...v, user }; });

/** Tên tab cũng là tên file khi lưu PDF */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const v = await load((await params).id);
  return { title: v ? `${CONTRACT_KIND_LABEL[v.contract.kind]} - ${v.employee.fullName}` : "Hợp đồng" };
}

/** Hợp đồng của một nhân viên: nháp thì soạn, đã ký thì chỉ xem. Nhân viên mở được bản đã ký của mình */
export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const v = await load((await params).id);
  if (!v) notFound();
  const { contract: c, employee: e, manage, user } = v, today = todayISO(), month = today.slice(0, 7), person = { id: e.id, fullName: e.fullName };
  const [{ employees, salaries }, { contracts }] = await Promise.all([hrData(), contractLists()]);
  const edit = manage && canEditPay(user, e), levels = salaries.filter((s) => s.employeeId === e.id), parent = contracts.find((x) => x.id === c.parentId);
  const previous = lastLabor(contracts.filter((x) => x.id !== c.id), e.id);
  return (
    <>
      {/* Lề trang in theo văn bản hành chính */}
      <style>{"@page { size: A4; margin: 20mm 15mm 20mm 30mm; }"}</style>
      <div className="contents print:hidden">
        <PageHeader
          title={`${CONTRACT_KIND_LABEL[c.kind]} · ${e.fullName}`} crumbs={manage ? [{ href: `/hr/employees?hd=${e.id}`, label: "Nhân viên" }] : [{ href: "/hr", label: "Nhân sự" }]}
          actions={<ContractActions id={c.id} word={manage} />}
        />
      </div>
      <PageBody>
        {c.status === "DRAFT" && edit ? (
          <ContractEditor
            contract={{ id: c.id, kind: c.kind, number: c.number, docDate: c.docDate, startDate: c.startDate, endDate: c.endDate, termMonths: c.termMonths, parentId: c.parentId, note: c.note, status: c.status }}
            employee={person} template={{ id: v.template.id, name: v.template.name }} sections={v.sections} values={v.values} auto={v.auto} overridden={v.overridden} missing={v.missing} dates={v.term} locked={v.locked} print={v.print}
            term={{ employee: { startDate: e.startDate, probationEnd: e.probationEnd }, previousEnd: previous?.endDate, parentStart: parent?.startDate, salaryFrom: levels[0]?.fromMonth }}
            people={employees.filter((x) => x.id !== e.id && isEmployed(x, today)).map((x) => ({ id: x.id, fullName: x.fullName }))}
            parents={contracts.filter((x) => x.employeeId === e.id && x.kind === "LABOR" && x.id !== c.id && x.status !== "CANCELLED").map((x) => ({ id: x.id, number: x.number }))}
            levels={levels} months={monthRange(`${Number(month.slice(0, 4)) - 1}-01`, shiftMonth(month, 3)).reverse()}
          />
        ) : (
          <SignedContract
            contract={{ id: c.id, kind: c.kind, number: c.number, startDate: c.startDate, endDate: c.endDate, termMonths: c.termMonths, status: c.status, signedOn: c.signedOn, scanUrl: c.scanUrl, note: c.note }}
            employee={person} sections={v.sections} values={v.values} manage={edit && c.status === "SIGNED"} parent={parent && { id: parent.id, number: parent.number }}
            drift={manage && !isAnnex(c.kind) && lastLabor(contracts, e.id)?.id === c.id ? contractDrift(contracts, e, salaries) : []}
          />
        )}
      </PageBody>
    </>
  );
}
