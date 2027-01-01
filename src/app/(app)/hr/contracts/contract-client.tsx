"use client";

import { FileDown, Pencil, Printer, RotateCcw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { cancelContract, deleteContract, fillContract, saveContractInfo, saveContractScan, saveContractSection, saveContractVar, signContract } from "@/app/actions/hr-contracts";
import { ActionDialog } from "@/components/action-dialog";
import { confirmDialog } from "@/components/confirm-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { ListBox, Pill, Section } from "@/components/lean";
import { NumField } from "@/components/num-cell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import {
  CONTRACT_KIND_LABEL, CONTRACT_STATUS_LABEL, CONTRACT_VARS, MAX_TERM, VAR_BY_KEY, VAR_GROUP_LABEL, isAnnex, isBlank, isOwnVar, sectionName, termOf, varsIn,
  type ContractKind, type ContractRow, type ContractStatus, type Drift, type MergedSection, type TermInput, type Values, type VarDef, type VarGroup,
} from "@/lib/hr/contract";
import type { SalaryLevel } from "@/lib/hr/domain";
import { SalaryDialog, useRun } from "../hr-client";
import { ContractDocument } from "./document";
import { SectionDialog } from "./section-dialog";

export const CONTRACT_TONE: Record<ContractStatus, "amber" | "green" | "gray"> = { DRAFT: "amber", SIGNED: "green", CANCELLED: "gray" };

/** Ngày bắt đầu, thời hạn: để trống thì app tính theo hồ sơ và tiếp tục cập nhật khi hồ sơ đổi */
export function TermFields({ kind, c, term, err }: { kind: ContractKind; c?: { startDate?: string; endDate?: string; termMonths?: number }; term: Omit<TermInput, "contract">; err: Record<string, string> }) {
  const [len, setLen] = useState(c ? (c.termMonths === undefined ? "date" : String(c.termMonths)) : "12"), [start, setStart] = useState(c?.startDate ?? "");
  const auto = termOf({ ...term, contract: { kind, docDate: todayISO(), termMonths: kind === "LABOR" ? 0 : undefined } });
  const hint = (d?: string) => (d ? `Trống = ${fmtDate(d)}` : "Hồ sơ chưa có ngày này");
  const from = { PROBATION: "ngày vào làm", LABOR: "ngày sau khi hết hợp đồng trước hoặc hết thử việc", COMMISSION: "ngày bắt đầu của hợp đồng chính", OTHER: "tháng áp dụng mức lương mới nhất" }[kind];
  return (
    <>
      <Field label={isAnnex(kind) ? "Áp dụng từ ngày" : "Ngày bắt đầu"} htmlFor="ct-start" error={err.startDate} info={`Để trống thì lấy ${from}, hồ sơ đổi thì đổi theo`} hint={!start && hint(auto.start)}>
        <Input id="ct-start" type="date" name="startDate" value={start} onChange={(e) => setStart(e.target.value)} />
      </Field>
      {kind === "PROBATION" && <Field label="Ngày kết thúc" htmlFor="ct-end" error={err.endDate} info="Để trống thì lấy ngày hết thử việc ở hồ sơ" hint={hint(auto.end)}><Input id="ct-end" type="date" name="endDate" defaultValue={c?.endDate} /></Field>}
      {kind === "LABOR" && (
        <Field label="Thời hạn" htmlFor="ct-term" error={err.term} info={`Xác định thời hạn tối đa ${MAX_TERM} tháng, ký nhiều nhất 2 lần; sau đó phải ký không xác định thời hạn (Điều 20 Bộ luật Lao động)`}>
          <NativeSelect id="ct-term" name="term" value={len} onChange={(e) => setLen(e.target.value)}>
            {[...new Set([6, 12, 24, 36, ...(Number(len) > 0 ? [Number(len)] : [])])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} tháng</option>)}
            <option value="0">Không xác định thời hạn</option>
            <option value="date">Tới một ngày</option>
          </NativeSelect>
        </Field>
      )}
      {kind === "LABOR" && len === "date" && <Field label="Ngày kết thúc" htmlFor="ct-end" error={err.endDate}><Input id="ct-end" type="date" name="endDate" defaultValue={c?.endDate} /></Field>}
    </>
  );
}

/** Ô điền một biến còn thiếu */
function FillInput({ v, people, err }: { v: VarDef; people: { id: string; fullName: string }[]; err: Record<string, string> }) {
  const f = v.fill!, name = "profile" in f ? f.profile : f.setting, id = `fill-${name}`;
  return (
    <Field label={v.label} htmlFor={id} error={err[name]}>
      {f.type === "gender" ? <NativeSelect id={id} name={name} defaultValue=""><option value="">Chọn</option><option value="M">Nam</option><option value="F">Nữ</option></NativeSelect>
        : f.type === "manager" ? <NativeSelect id={id} name={name} defaultValue=""><option value="">Chọn</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</NativeSelect>
        : f.type === "int" ? <NumField id={id} name={name} kind="INT" />
        : <Input id={id} name={name} type={f.type === "date" ? "date" : f.type === "time" ? "time" : "text"} />}
    </Field>
  );
}

interface EditorProps {
  contract: Pick<ContractRow, "id" | "kind" | "number" | "docDate" | "startDate" | "endDate" | "termMonths" | "parentId" | "note" | "status" | "signedOn" | "scanUrl">;
  employee: { id: string; fullName: string };
  template: { id: string; name: string };
  sections: MergedSection[];
  values: Values;
  auto: Values;
  overridden: string[];
  missing: string[];
  term: Omit<TermInput, "contract">;
  dates: { start?: string; end?: string };
  locked: boolean;
  print: string;
  people: { id: string; fullName: string }[];
  /** Hợp đồng lao động của người này, để chọn hợp đồng chính cho phụ lục */
  parents: { id: string; number: string }[];
  levels: SalaryLevel[];
  months: string[];
}

/** Nháp: điền chỗ thiếu, sửa riêng từng biến và lời văn, rồi đánh dấu đã ký */
export function ContractEditor({ contract: c, employee, template, sections, values, auto, overridden, missing, term, dates, locked, print, people, parents, levels, months }: EditorProps) {
  const router = useRouter(), { pending, run } = useRun();
  const [open, setOpen] = useState<{ kind: "fill" | "info" | "var"; key?: string } | null>(null);
  const at = (kind: "fill" | "info" | "var") => ({ open: open?.kind === kind, onOpenChange: (o: boolean) => setOpen(o ? { kind, key: open?.key } : null) });
  const onVar = (key: string) => setOpen({ kind: isOwnVar(key) ? "info" : missing.includes(key) && VAR_BY_KEY.get(key)?.fill ? "fill" : "var", key });
  const defs = missing.flatMap((k) => VAR_BY_KEY.get(k) ?? []), fillable = defs.filter((v) => v.fill), elsewhere = defs.filter((v) => !v.fill);
  const inProfile = fillable.filter((v) => "profile" in v.fill!), inSettings = fillable.filter((v) => "setting" in v.fill!);
  const edited = sections.filter((s) => s.original), v = open?.key ? VAR_BY_KEY.get(open.key) : undefined;
  const used = varsIn(sections);
  const period = isAnnex(c.kind) ? (dates.start ? `Từ ${fmtDate(dates.start)}` : "—") : c.kind === "LABOR" && c.termMonths === 0 ? `Từ ${fmtDate(dates.start)}, không xác định thời hạn` : dates.start || dates.end ? `${fmtDate(dates.start)} – ${fmtDate(dates.end)}` : "—";

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem] print:block">
      <div className="min-w-0">
        <ContractDocument
          sections={sections} values={values} overridden={overridden} onVar={onVar}
          tools={(s) => (
            <>
              <SectionDialog
                trigger={<Button size="icon-sm" variant="ghost" aria-label={`Sửa ${sectionName(s.original ?? s)}`}><Pencil /></Button>}
                title={`Sửa riêng: ${sectionName(isBlank(s) ? (s.original ?? s) : s)}`} description={`Chỉ đổi trong hợp đồng của ${employee.fullName}, mẫu giữ nguyên. Xoá trống cả hai ô = bỏ điều khoản này.`}
                section={s} original={s.original ?? { title: s.title, body: s.body }} values={values} onSave={(data) => saveContractSection(c.id, s.id, { title: s.title, body: s.body }, data)}
              />
              {s.original && <Button size="icon-sm" variant="ghost" disabled={pending} aria-label={`Lấy lại lời mẫu: ${sectionName(s.original)}`} title="Lấy lại lời mẫu" onClick={() => run(() => saveContractSection(c.id, s.id, { title: s.title, body: s.body }, null), "Đã về theo mẫu")}><RotateCcw /></Button>}
            </>
          )}
        />
      </div>
      <aside className="space-y-5 max-xl:order-first xl:sticky xl:top-32 print:hidden">
        <Section
          box
          title="Thông tin hợp đồng"
          action={
            <ActionDialog {...at("info")} trigger={<Button size="sm" variant="outline"><Pencil /> Sửa</Button>} title="Thông tin hợp đồng" action={saveContractInfo.bind(null, c.id)} formClassName="sm:grid-cols-2">
              {(err) => (
                <>
                  <Field label="Số hợp đồng" htmlFor="ct-number" error={err.number} info="App tự cấp số kế tiếp trong năm. Đổi được, vd. nối tiếp số hợp đồng giấy đang dùng."><Input id="ct-number" name="number" defaultValue={c.number} required /></Field>
                  <Field label="Ngày lập" htmlFor="ct-doc" error={err.docDate}><Input id="ct-doc" type="date" name="docDate" defaultValue={c.docDate} required /></Field>
                  <TermFields kind={c.kind} c={c} term={term} err={err} />
                  {isAnnex(c.kind) && (
                    <Field label="Hợp đồng chính" htmlFor="ct-parent" error={err.parentId} className="col-span-full">
                      <NativeSelect id="ct-parent" name="parentId" defaultValue={c.parentId ?? ""}><option value="">Chưa chọn</option>{parents.map((p) => <option key={p.id} value={p.id}>{p.number}</option>)}</NativeSelect>
                    </Field>
                  )}
                  <Field label="Ghi chú" htmlFor="ct-note" error={err.note} info="Nội bộ, không in ra" className="col-span-full"><Input id="ct-note" name="note" defaultValue={c.note} /></Field>
                </>
              )}
            </ActionDialog>
          }
        >
          <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Số</dt><dd className="font-medium">{c.number}</dd>
            <dt className="text-muted-foreground">{isAnnex(c.kind) ? "Áp dụng" : "Thời hạn"}</dt><dd>{period}</dd>
            <dt className="text-muted-foreground">Mẫu</dt><dd><Link href={`/templates/contracts/${template.id}`} className="underline-offset-4 hover:underline">{template.name}</Link></dd>
            {c.note && <><dt className="text-muted-foreground">Ghi chú</dt><dd>{c.note}</dd></>}
          </dl>
        </Section>

        {(missing.length > 0 || locked) && (
          <Section
            title="Còn thiếu" count={missing.length}
            action={fillable.length > 0 && (
              <ActionDialog {...at("fill")} trigger={<Button size="sm">Điền</Button>} title="Điền chỗ còn thiếu" action={fillContract.bind(null, c.id)} className="sm:max-w-2xl" formClassName="sm:grid-cols-2" info="Ô để trống thì giữ nguyên. Thông tin cá nhân ghi vào hồ sơ nhân viên; thông tin công ty và quy định dùng cho mọi hợp đồng về sau.">
                {(err) => (
                  <>
                    {inProfile.length > 0 && <h4 className="col-span-full border-b pb-1 text-sm font-semibold">Hồ sơ {employee.fullName}</h4>}
                    {inProfile.map((x) => <FillInput key={x.key} v={x} people={people} err={err} />)}
                    {inSettings.length > 0 && <h4 className="col-span-full mt-2 border-b pb-1 text-sm font-semibold">Công ty và quy định, dùng cho mọi hợp đồng</h4>}
                    {inSettings.map((x) => <FillInput key={x.key} v={x} people={people} err={err} />)}
                  </>
                )}
              </ActionDialog>
            )}
          >
            <ListBox className="divide-y">
              {locked && <p className="px-3 py-2 text-sm text-amber-700">Số CCCD, số tài khoản đã lưu nhưng bản thử không có khoá để đọc</p>}
              {fillable.length > 0 && <p className="px-3 py-2 text-sm">{fillable.map((x) => x.label).join(", ")}</p>}
              {elsewhere.map((x) => (
                <div key={x.key} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <span className="min-w-0 flex-1">{x.label}</span>
                  {x.from === "Lương" ? <SalaryDialog employee={employee} levels={levels} months={months} />
                    : isOwnVar(x.key) ? <Button size="sm" variant="ghost" onClick={() => setOpen({ kind: "info" })}>Điền</Button>
                    : <Button size="sm" variant="ghost" onClick={() => setOpen({ kind: "var", key: x.key })}>Điền</Button>}
                </div>
              ))}
            </ListBox>
          </Section>
        )}

        {(overridden.length > 0 || edited.length > 0) && (
          <Section title="Đã sửa riêng" count={overridden.length + edited.length} info="Khác hồ sơ hoặc khác mẫu, chỉ trong hợp đồng này. Hồ sơ, bảng lương không đổi theo.">
            <ListBox className="divide-y text-sm">
              {overridden.map((k) => (
                <div key={k} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="min-w-0 flex-1"><span className="text-muted-foreground">{VAR_BY_KEY.get(k)?.label}:</span> {values[k]}</span>
                  <Button size="icon-sm" variant="ghost" disabled={pending} title={`Về giá trị tự điền${auto[k] ? `: ${auto[k]}` : ""}`} aria-label={`Về giá trị tự điền: ${VAR_BY_KEY.get(k)?.label}`} onClick={() => run(() => saveContractVar(c.id, k, ""), "Đã về giá trị tự điền")}><RotateCcw /></Button>
                </div>
              ))}
              {edited.map((s) => <a key={s.id} href={`#dk-${s.id}`} className="block px-3 py-1.5 hover:bg-muted">{isBlank(s) ? "Bỏ: " : "Lời văn: "}{sectionName(isBlank(s) ? s.original! : s)}</a>)}
            </ListBox>
          </Section>
        )}

        <details className="group text-sm">
          <summary className="cursor-pointer font-medium">Mọi mục trong hợp đồng ({used.length})</summary>
          {(Object.keys(VAR_GROUP_LABEL) as VarGroup[]).map((g) => {
            const of = CONTRACT_VARS.filter((x) => x.group === g && used.includes(x.key));
            return of.length > 0 && (
              <div key={g} className="mt-3">
                <p className="text-xs font-semibold text-muted-foreground">{VAR_GROUP_LABEL[g]}</p>
                {of.map((x) => <button key={x.key} type="button" onClick={() => onVar(x.key)} className="block w-full rounded px-1 py-0.5 text-left hover:bg-muted"><span className="text-muted-foreground">{x.label}:</span> {values[x.key] ?? <span className="text-amber-700">thiếu</span>}</button>)}
              </div>
            );
          })}
        </details>

        <div className="flex flex-wrap gap-2 border-t pt-4">
          <SignDialog id={c.id} employee={employee} missing={defs} print={print} />
          <Button size="sm" variant="ghost" className="text-destructive" disabled={pending} onClick={() => confirmDialog(`Xoá bản nháp ${c.number}? Phần đã sửa riêng mất theo, hồ sơ nhân viên giữ nguyên.`, "Xoá").then((ok) => { if (ok) run(() => deleteContract(c.id), "Đã xoá", () => router.push(`/hr/employees?hd=${employee.id}`)); })}><Trash2 /> Xoá nháp</Button>
        </div>
      </aside>

      {v && (
        <ActionDialog
          {...at("var")} title={`Sửa riêng: ${v.label}`} action={(_, f) => saveContractVar(c.id, v.key, String(f.get("value") ?? ""))}
          description={`Chỉ đổi chữ trong hợp đồng của ${employee.fullName}${v.from || v.fill ? `. Muốn đổi số gốc thì sửa ở ${v.from ?? ("profile" in v.fill! ? "Hồ sơ nhân viên" : "Thông số kinh doanh › Nhân sự")}` : ""}.`}
        >
          {(err) => (
            <Field label={v.label} htmlFor="ct-value" error={err.value} hint={auto[v.key] ? `Xoá trống = tự điền: ${auto[v.key]}` : "Xoá trống = bỏ sửa riêng"}><Input id="ct-value" name="value" autoComplete="off" defaultValue={values[v.key]} /></Field>
          )}
        </ActionDialog>
      )}
    </div>
  );
}

function SignDialog({ id, employee, missing, print }: { id: string; employee: { fullName: string }; missing: VarDef[]; print: string }) {
  return (
    <ActionDialog
      trigger={<Button size="sm">Đánh dấu đã ký</Button>} title="Hợp đồng đã ký" submitLabel="Đã ký" successMessage="Đã lưu hợp đồng đã ký" action={signContract.bind(null, id)} formClassName="sm:grid-cols-2"
      description={`Khoá nội dung đang hiện: sau đó mẫu, hồ sơ, quy định đổi cũng không đổi hợp đồng này. ${employee.fullName} xem được trong mục Nhân sự của mình. Kiểm lại nội dung trên màn khớp bản giấy hai bên đã ký.`}
    >
      {(err) => (
        <>
          <input type="hidden" name="was" value={print} />
          <Field label="Ngày ký" htmlFor="sg-date" error={err.signedOn}><Input id="sg-date" type="date" name="signedOn" defaultValue={todayISO()} required /></Field>
          <Field label="Link bản scan" htmlFor="sg-scan" error={err.scanUrl} info="File trên Google Drive, chia sẻ cho nhân viên đó xem được. Gắn sau cũng được."><Input id="sg-scan" name="scanUrl" placeholder="https://…" /></Field>
          {missing.length > 0 && (
            <label className="col-span-full flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <input type="checkbox" name="missingOk" className="mt-1" />
              <span>Còn thiếu {missing.map((v) => v.label).join(", ")}: bản lưu để chỗ chấm. <b className="font-medium">Đã điền tay trên bản giấy.</b>{err.missingOk && <span className="block text-destructive">{err.missingOk}</span>}</span>
            </label>
          )}
        </>
      )}
    </ActionDialog>
  );
}

/** Bản đã ký: chỉ xem. Quản lý gắn link scan, huỷ có lý do */
export function SignedContract({ contract: c, employee, sections, values, manage, drift, parent }: {
  contract: Pick<ContractRow, "id" | "kind" | "number" | "startDate" | "endDate" | "termMonths" | "status" | "signedOn" | "scanUrl" | "note">;
  employee: { id: string; fullName: string };
  sections: MergedSection[];
  values: Values;
  /** Được gắn scan / huỷ */
  manage: boolean;
  drift: Drift[];
  parent?: { id: string; number: string };
}) {
  const row = (label: string, value: React.ReactNode) => <><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></>;
  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem] print:block">
      <div className="min-w-0"><ContractDocument signed sections={sections} values={values} /></div>
      <aside className="space-y-5 max-xl:order-first xl:sticky xl:top-32 print:hidden">
        <Section box title="Thông tin hợp đồng" action={<Pill tone={CONTRACT_TONE[c.status]}>{CONTRACT_STATUS_LABEL[c.status]}</Pill>}>
          <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
            {row("Số", <b className="font-medium">{c.number}</b>)}
            {row("Ngày ký", fmtDate(c.signedOn))}
            {row(isAnnex(c.kind) ? "Áp dụng từ" : "Bắt đầu", fmtDate(c.startDate))}
            {!isAnnex(c.kind) && row("Kết thúc", c.endDate ? fmtDate(c.endDate) : "Không xác định thời hạn")}
            {parent && row("Kèm hợp đồng", <Link href={`/hr/contracts/${parent.id}`} className="underline-offset-4 hover:underline">{parent.number}</Link>)}
            {row("Bản scan", <span className="flex flex-wrap items-center gap-x-2">
              {c.scanUrl ? <a href={c.scanUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">Mở file</a> : <span className="text-muted-foreground">Chưa có</span>}
              {manage && (
                <ActionDialog trigger={<Button size="icon-sm" variant="ghost" aria-label="Sửa link bản scan"><Pencil /></Button>} title="Bản scan" action={saveContractScan.bind(null, c.id)}>
                  {(err) => <Field label="Link bản scan" htmlFor="sc-url" error={err.scanUrl} info="File trên Google Drive, chia sẻ cho nhân viên đó xem được"><Input id="sc-url" name="scanUrl" defaultValue={c.scanUrl} placeholder="https://…" /></Field>}
                </ActionDialog>
              )}
            </span>)}
            {c.status === "CANCELLED" && c.note && row("Lý do huỷ", c.note)}
          </dl>
        </Section>
        {drift.length > 0 && (
          <Section title="Khác hồ sơ hiện tại" action={<Button asChild size="sm" variant="outline"><Link href={`/hr/employees?hd=${employee.id}`}>Lập phụ lục</Link></Button>}>
            <ListBox className="divide-y text-sm">{drift.map((d) => <p key={d.key} className="px-3 py-1.5"><span className="text-muted-foreground">{d.label}:</span> {d.from} → {d.to}</p>)}</ListBox>
          </Section>
        )}
        {manage && (
          <div className="border-t pt-4">
            <ActionDialog trigger={<Button size="sm" variant="ghost" className="text-destructive">Huỷ hợp đồng</Button>} title={`Huỷ hợp đồng ${c.number}`} submitLabel="Huỷ hợp đồng" successMessage="Đã huỷ" action={cancelContract.bind(null, c.id)} description="Dùng khi đánh dấu nhầm hoặc hai bên bỏ hợp đồng. Bản lưu vẫn giữ để tra, nhân viên không còn thấy, app coi như chưa ký.">
              {(err) => <Field label="Lý do" htmlFor="cc-note" error={err.note}><Input id="cc-note" name="note" required /></Field>}
            </ActionDialog>
          </div>
        )}
        {sections.length > 0 && !manage && <p className="flex items-center text-sm text-muted-foreground">Số giấy tờ đã che<InfoTip>Bản đầy đủ là bản giấy hoặc bản scan</InfoTip></p>}
      </aside>
    </div>
  );
}

export function ContractActions({ id, word }: { id: string; word: boolean }) {
  return (
    <>
      {word && <Button asChild size="sm" variant="outline"><a href={`/api/hr/contracts/${id}`} download><FileDown /> Word</a></Button>}
      <Button size="sm" variant="outline" onClick={() => window.print()}><Printer /> In / PDF</Button>
    </>
  );
}
