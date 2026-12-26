"use client";

import { ArrowDown, ArrowUp, MoreHorizontal, Pencil, Plus, Settings2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteTemplateSection, moveTemplateSection, saveContractTemplate, saveTemplateSection } from "@/app/actions/hr-contracts";
import { ActionDialog } from "@/components/action-dialog";
import { confirmDialog } from "@/components/confirm-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { NumField } from "@/components/num-cell";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { CONTRACT_KINDS, CONTRACT_KIND_LABEL, sectionName, type ContractSection, type ContractTemplate, type Values } from "@/lib/hr/contract";
import { DEPARTMENTS, DEPARTMENT_LABEL } from "@/lib/hr/domain";
import { ContractDocument } from "../hr/contracts/document";
import { SectionDialog } from "../hr/contracts/section-dialog";
import { useRun } from "../hr/hr-client";

type Meta = Pick<ContractTemplate, "id" | "name" | "kind" | "departments" | "active" | "sort">;

/** Tên, loại, phòng ban của mẫu. Mẫu mới chép từ mẫu có sẵn rồi sửa từng điều khoản */
export function ContractTemplateDialog({ t, all = [] }: { t?: Meta; all?: Meta[] }) {
  const router = useRouter();
  return (
    <ActionDialog
      trigger={t ? <Button size="sm" variant="outline"><Settings2 /> Thông tin mẫu</Button> : <Button size="sm"><Plus /> Thêm mẫu</Button>}
      title={t ? "Thông tin mẫu" : "Thêm mẫu hợp đồng"} formClassName="sm:grid-cols-2"
      action={async (st, form) => { const r = await saveContractTemplate(t?.id ?? null, st, form); if (r.ok && !t) router.push(`/templates/contracts/${r.id}`); return r; }}
    >
      {(e) => (
        <>
          <Field label="Tên mẫu" htmlFor="tp-name" error={e.name} className="col-span-full"><Input id="tp-name" name="name" defaultValue={t?.name} required /></Field>
          {t ? <input type="hidden" name="kind" value={t.kind} /> : (
            <Field label="Loại" htmlFor="tp-kind" error={e.kind}><NativeSelect id="tp-kind" name="kind" defaultValue="LABOR">{CONTRACT_KINDS.map((k) => <option key={k} value={k}>{CONTRACT_KIND_LABEL[k]}</option>)}</NativeSelect></Field>
          )}
          {!t && <Field label="Chép từ" htmlFor="tp-copy" error={e.copyFrom}><NativeSelect id="tp-copy" name="copyFrom" defaultValue={all.find((x) => x.kind === "LABOR")?.id ?? ""}><option value="">Mẫu trống</option>{all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</NativeSelect></Field>}
          <Field label="Thứ tự" htmlFor="tp-sort" error={e.sort}><NumField id="tp-sort" name="sort" kind="INT" defaultValue={t?.sort ?? 100} /></Field>
          <Field label="Chọn sẵn cho phòng ban" info="Lập hợp đồng cho người phòng này thì mẫu được chọn sẵn. Không tick phòng nào = dùng cho mọi phòng." className="col-span-full">
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">{DEPARTMENTS.map((d) => <label key={d} className="flex items-center gap-1.5"><input type="checkbox" name="departments" value={d} defaultChecked={t?.departments.includes(d)} /> {DEPARTMENT_LABEL[d]}</label>)}</div>
          </Field>
          <label className="col-span-full flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={t?.active ?? true} /> Đang dùng</label>
        </>
      )}
    </ActionDialog>
  );
}

/** Soạn mẫu ngay trên trang giấy: mỗi điều khoản sửa, chuyển chỗ, thêm, xoá riêng */
export function TemplateEditor({ id, sections, values }: { id: string; sections: ContractSection[]; values: Values }) {
  const { pending, run } = useRun();
  const [after, setAfter] = useState<string | null>(null);
  const remove = (s: ContractSection) => confirmDialog(`Xoá “${sectionName(s)}” khỏi mẫu? Hợp đồng nháp theo mẫu này cũng bỏ điều đó, hợp đồng đã ký giữ nguyên.`, "Xoá").then((ok) => { if (ok) run(() => deleteTemplateSection(id, s.id), "Đã xoá"); });
  return (
    <>
      <ContractDocument
        template sections={sections} values={values}
        tools={(s, i) => {
          const name = sectionName(s);
          return (
            <>
              <SectionDialog trigger={<Button size="icon-sm" variant="ghost" aria-label={`Sửa ${name}`}><Pencil /></Button>} title={`Sửa: ${name}`} section={s} values={values} align onSave={(data) => saveTemplateSection(id, s.id, null, { title: s.title, body: s.body }, data)} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" disabled={pending} aria-label={`Thao tác khác: ${name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onSelect={() => setAfter(s.id)}><Plus /> Thêm điều khoản sau</DropdownMenuItem>
                  <DropdownMenuItem disabled={i === 0} onSelect={() => run(() => moveTemplateSection(id, s.id, -1), "Đã chuyển")}><ArrowUp /> Chuyển lên</DropdownMenuItem>
                  <DropdownMenuItem disabled={i === sections.length - 1} onSelect={() => run(() => moveTemplateSection(id, s.id, 1), "Đã chuyển")}><ArrowDown /> Chuyển xuống</DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onSelect={() => void remove(s)}><Trash2 /> Xoá</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          );
        }}
      />
      <SectionDialog open={after !== null} onOpenChange={(o) => !o && setAfter(null)} title="Thêm điều khoản" section={{ title: "", body: "" }} values={values} align onSave={(data) => saveTemplateSection(id, null, after, null, data)} />
    </>
  );
}
