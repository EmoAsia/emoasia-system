"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Repeat, Upload } from "lucide-react";
import { toast } from "sonner";
import { convertLegacy, previewTripImport, runTripImport, type LegacyConvert, type TripPreview } from "@/app/actions/trip-import";
import { Field } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { ToneBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRun } from "@/components/use-run";
import { TRIP_TAB_LABEL, TRIP_TABS, type TripTab } from "@/lib/import/trip-template";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

const KIND = { create: ["green", "Tạo"], update: ["blue", "Sửa"], deactivate: ["amber", "Ngưng"] } as const;
type RunResult = Awaited<ReturnType<typeof runTripImport>>;

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Nhập file .xlsx theo mẫu: chạy thử → xem chênh lệch → nhập */
export function TripImport() {
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<TripPreview | null>(null);
  const [done, setDone] = useState<RunResult | null>(null);
  const [showWarn, setShowWarn] = useState(true);
  const [open, setOpen] = useState<TripTab | null>(null);
  const [pending, start] = useRun();

  const run = (kind: "preview" | "import") =>
    start(async () => {
      const fd = new FormData(form.current!);
      if (kind === "preview") {
        const r = await previewTripImport(fd);
        if (!r.ok) return void toast.error(r.error);
        setPreview(r);
        setDone(null);
        setOpen(null);
        toast.success("Đã chạy thử — chưa ghi gì vào database");
      } else {
        const r = await runTripImport(fd);
        if (!r.ok) return void toast.error(r.error);
        setDone(r);
        setPreview(null);
        form.current?.reset();
        toast.success("Đã nhập dữ liệu");
      }
    });

  const errors = preview?.issues.filter((i) => i.level === "error") ?? [];
  const warnings = preview?.issues.filter((i) => i.level === "warning") ?? [];
  const shown = [...errors, ...(showWarn ? warnings : [])];
  const total = (k: "create" | "update") => Object.values(preview?.tabs ?? {}).reduce((t, x) => t + (x?.[k] ?? 0), 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Nhập file theo mẫu
          <InfoTip>
            Google Sheets: <b>Tệp › Tải xuống › Microsoft Excel (.xlsx)</b>. Sửa theo code: ô trống ở cột có trong file = xoá giá trị cũ, cột không có trong file = giữ nguyên.
            Không xoá gì: follow-up và tiền khách đã có giữ nguyên, chỉ thêm dòng mới. File chỉ được đọc khi bấm nút, không lưu lại.
          </InfoTip>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form ref={form} className="flex flex-wrap items-end gap-3" onSubmit={(e) => e.preventDefault()}>
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="trip-file" className="mb-1.5 block text-sm font-medium">File .xlsx</label>
            <Input id="trip-file" name="file" type="file" accept={`.xlsx,${XLSX_TYPE}`} onChange={() => { setPreview(null); setDone(null); }} />
          </div>
          <Button type="button" variant="outline" disabled={pending} onClick={() => run("preview")}>
            <FileSpreadsheet /> {pending && !preview ? "Đang đọc…" : "Chạy thử (không ghi gì)"}
          </Button>
          {preview && (
            <div className="flex w-full flex-wrap items-center gap-3 rounded-lg border p-3">
              {preview.canImport ? (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="confirm" className="size-4" /> Đã xem kết quả chạy thử
                  </label>
                  <Button type="button" disabled={pending || total("create") + total("update") === 0} onClick={() => confirmDialog(`Nhập ${preview.fileName}: tạo ${total("create")}, sửa ${total("update")} dòng?`, "Nhập").then((ok) => { if (ok) run("import"); })}>
                    <Upload /> {pending ? "Đang nhập…" : `Nhập (tạo ${total("create")} · sửa ${total("update")})`}
                  </Button>
                  {preview.placeholders.length > 0 && <span className="text-sm text-amber-700 dark:text-amber-400">Sẽ tạo tài khoản tạm đã khoá: {preview.placeholders.join(", ")}</span>}
                </>
              ) : (
                <span className="text-sm font-medium text-destructive">Còn {errors.length} lỗi — sửa trên Sheets rồi chạy thử lại. Chưa ghi gì.</span>
              )}
            </div>
          )}
        </form>

        {done?.ok && (
          <Alert>
            <CheckCircle2 />
            <AlertTitle>Đã nhập xong</AlertTitle>
            <AlertDescription>
              {TRIP_TABS.filter((t) => done.summary[t]).map((t) => {
                const x = done.summary[t]!;
                return `${TRIP_TAB_LABEL[t]}: tạo ${x.create}, sửa ${x.update}`;
              }).join(" · ")}
              {done.summary.placeholderUsers?.length ? ` · Tài khoản tạm (đã khoá): ${done.summary.placeholderUsers.join(", ")} — sửa ở Quản trị › Người dùng.` : ""}
            </AlertDescription>
          </Alert>
        )}

        {preview && (
          <>
            {preview.ignoredSheets.length > 0 && <p className="text-sm text-muted-foreground">Tab bỏ qua (không thuộc mẫu): {preview.ignoredSheets.join(", ")}</p>}
            <div className="overflow-x-auto rounded-md border">
              <Table className="min-w-[32rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Tab</TableHead>
                    <TableHead className="text-right">Tạo</TableHead>
                    <TableHead className="text-right">Sửa</TableHead>
                    <TableHead className="text-right">Không đổi</TableHead>
                    <TableHead className="pr-4 text-right">Lỗi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {TRIP_TABS.filter((t) => preview.tabs[t] || preview.issues.some((i) => i.tab === t)).map((t) => {
                    const x = preview.tabs[t];
                    const err = errors.filter((i) => i.tab === t).length;
                    const hasChanges = !!x?.changes.length;
                    return (
                      <TableRow key={t} className={cn(hasChanges && "cursor-pointer", open === t && "bg-muted/50")} onClick={() => hasChanges && setOpen(open === t ? null : t)}>
                        <TableCell className="pl-4">
                          <span className="font-medium">{TRIP_TAB_LABEL[t]}</span> <span className="font-mono text-xs text-muted-foreground">{t}</span>
                          {hasChanges && <span className="ml-2 text-xs text-primary">{open === t ? "ẩn" : "xem"} thay đổi</span>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{x?.create ?? 0}</TableCell>
                        <TableCell className="text-right tabular-nums">{x?.update ?? 0}</TableCell>
                        <TableCell className="text-right text-muted-foreground tabular-nums">{x?.unchanged ?? 0}</TableCell>
                        <TableCell className={cn("pr-4 text-right tabular-nums", err && "font-medium text-destructive")}>{err}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {open && preview.tabs[open] && (
              <div className="rounded-md border">
                <div className="border-b px-4 py-2 text-sm font-medium">Thay đổi — {TRIP_TAB_LABEL[open]}{preview.tabs[open]!.changes.length >= 50 && " (50 dòng đầu)"}</div>
                <ul className="max-h-96 divide-y overflow-y-auto text-sm">
                  {preview.tabs[open]!.changes.map((ch, i) => (
                    <li key={i} className="px-4 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <ToneBadge t={KIND[ch.kind][0]}>{KIND[ch.kind][1]}</ToneBadge>
                        <span className="font-mono text-xs">{ch.key}</span>
                        {ch.row && <span className="text-xs text-muted-foreground">dòng {ch.row}</span>}
                      </div>
                      {ch.fields && ch.fields.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-xs">
                          {ch.fields.map((f) => (
                            <li key={f.field} className="break-words"><span className="text-muted-foreground">{f.field}:</span> <s className="text-muted-foreground">{f.from || "—"}</s> → <b>{f.to || "—"}</b></li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <IssueList errors={errors.length} warnings={warnings.length} showWarn={showWarn} setShowWarn={setShowWarn}>
              {shown.map((i, n) => (
                <li key={n} className="flex gap-2 px-4 py-1.5">
                  <span className={cn("shrink-0 font-mono text-xs leading-5", i.level === "error" ? "text-destructive" : "text-amber-700 dark:text-amber-400")}>
                    {i.tab}{i.row ? `:${i.row}` : ""}
                  </span>
                  <span>{i.message}</span>
                </li>
              ))}
            </IssueList>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function IssueList({ errors, warnings, showWarn, setShowWarn, children }: { errors: number; warnings: number; showWarn: boolean; setShowWarn: (v: boolean) => void; children: React.ReactNode[] }) {
  return (
    <div className="rounded-md border">
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-2 text-sm">
        <span className="font-medium">{errors} lỗi · {warnings} cảnh báo</span>
        <label className="ml-auto inline-flex items-center gap-2 text-xs"><input type="checkbox" checked={showWarn} onChange={(e) => setShowWarn(e.target.checked)} /> Hiện cảnh báo</label>
      </div>
      {children.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">{warnings && !showWarn ? "Không có lỗi." : "Không có lỗi / cảnh báo."}</p> : <ul className="max-h-96 divide-y overflow-y-auto text-sm">{children}</ul>}
    </div>
  );
}

function download(base64: string, name: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: XLSX_TYPE }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const LEGACY_LABEL = { requests: "All Requests", followUps: "Follow up 2026", bookings: "All Bookings", opsList: "LIST OF BOOKINGS 2026" } as const;

/** Sheet cũ (.xlsx / .csv) → file mẫu chuẩn để xem / sửa / nhập. Không ghi gì. */
export function LegacyConvertCard() {
  const form = useRef<HTMLFormElement>(null);
  const [res, setRes] = useState<LegacyConvert | null>(null);
  const [showWarn, setShowWarn] = useState(false);
  const [pending, start] = useRun();

  const run = () =>
    start(async () => {
      const r = await convertLegacy(new FormData(form.current!));
      if (!r.ok) return void toast.error(r.error);
      setRes(r);
      download(r.base64, r.fileName);
      toast.success("Đã chuyển — file mẫu đang tải về. Chưa ghi gì vào database");
    });

  const errors = res?.issues.filter((i) => i.level === "error") ?? [];
  const warns = res?.issues.filter((i) => i.level === "warn") ?? [];
  const shown = [...errors, ...(showWarn ? warns : [])];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Chuyển từ sheet cũ
          <InfoTip>
            Chọn file tải từ Manage Requests, Manage Bookings, LIST OF BOOKINGS (.xlsx cả file, hoặc .csv từng tab). App tự nhận tab All Requests, Follow up 2026, All Bookings, 2026 theo tiêu đề cột,
            chuyển sang file mẫu chuẩn để xem / sửa rồi nhập ở mục Nhập file theo mẫu. Tour đã kết thúc coi như đã thu đủ tiền, hoa hồng chốt đúng số trên sheet.
          </InfoTip>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form ref={form} className="grid gap-4 md:grid-cols-[1fr_12rem_auto] md:items-end" onSubmit={(e) => e.preventDefault()}>
          <Field label="File sheet cũ (.xlsx / .csv)" htmlFor="legacy-files">
            <Input id="legacy-files" name="files" type="file" multiple accept={`.xlsx,.csv,${XLSX_TYPE},text/csv`} onChange={() => setRes(null)} />
          </Field>
          <Field label="Lấy dữ liệu từ ngày" htmlFor="legacy-from" info="Request nhận từ ngày này; booking chốt hoặc kết thúc từ ngày này (và mọi tour chưa kết thúc)">
            <Input id="legacy-from" name="from" type="date" defaultValue="2026-01-01" onChange={() => setRes(null)} />
          </Field>
          <Button type="button" variant="outline" disabled={pending} onClick={run}>
            <Repeat /> {pending ? "Đang chuyển…" : "Chuyển sang mẫu"}
          </Button>
        </form>

        {res && (
          <>
            <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
              <span>
                {TRIP_TABS.map((t) => `${TRIP_TAB_LABEL[t]} ${res.counts[t]}`).join(" · ")}
                {res.skipped.requests + res.skipped.bookings > 0 && ` · bỏ qua ${res.skipped.requests} request, ${res.skipped.bookings} booking (ngoài phạm vi / lỗi)`}
              </span>
              <Button type="button" size="sm" className="ml-auto" onClick={() => download(res.base64, res.fileName)}><Download /> Tải file mẫu</Button>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2 rounded-md border p-4 text-sm">
                <div className="font-medium">Tab nhận ra</div>
                <ul className="space-y-1">
                  {(Object.keys(LEGACY_LABEL) as (keyof typeof LEGACY_LABEL)[]).map((k) => (
                    <li key={k} className="flex flex-wrap gap-2">
                      <span className="w-40 shrink-0 text-muted-foreground">{LEGACY_LABEL[k]}</span>
                      {res.detected[k] ? <span className="min-w-0 break-words">{res.detected[k]}</span> : <ToneBadge t="gray">Không có</ToneBadge>}
                    </li>
                  ))}
                </ul>
                {res.unknown.length > 0 && <p className="text-muted-foreground">Bỏ qua (không nhận ra): {res.unknown.join(", ")}</p>}
                {(res.warnings.length > 0 || res.assumptions.length > 0) && (
                  <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                    {[...res.warnings, ...res.assumptions].map((a) => <li key={a}>{a}</li>)}
                  </ul>
                )}
              </div>
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Mã sales</TableHead>
                      <TableHead>Tài khoản</TableHead>
                      <TableHead className="text-right">Request</TableHead>
                      <TableHead className="pr-4 text-right">Booking</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {res.salesCodes.map((s) => (
                      <TableRow key={s.code}>
                        <TableCell className="pl-4 font-mono text-xs">{s.code}</TableCell>
                        <TableCell>{s.userName ?? <ToneBadge t="amber">Chưa gắn</ToneBadge>}</TableCell>
                        <TableCell className="text-right tabular-nums">{s.requests}</TableCell>
                        <TableCell className="pr-4 text-right tabular-nums">{s.bookings}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>

            <div className="rounded-md border">
              <div className="border-b px-4 py-2 text-sm font-medium">
                Đối chiếu với sheet (tháng kết thúc tour × sales)
                <InfoTip>Dòng tô vàng: lệch quá 1.000đ giữa sheet và số app sẽ tính sau khi nhập.</InfoTip>
              </div>
              <div className="max-h-96 overflow-auto">
                <Table className="min-w-[44rem]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Tháng</TableHead>
                      <TableHead>Sales</TableHead>
                      <TableHead className="text-right">Booking</TableHead>
                      <TableHead className="text-right">Doanh thu sheet / app</TableHead>
                      <TableHead className="text-right">Lợi nhuận sheet / app</TableHead>
                      <TableHead className="pr-4 text-right">Hoa hồng sheet / app</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {res.reconcile.map((r) => (
                      <TableRow key={`${r.month}${r.salesCode}`} className={cn(r.diff && "bg-amber-50 dark:bg-amber-950/30")}>
                        <TableCell className="pl-4">{r.month}</TableCell>
                        <TableCell className="font-mono text-xs">{r.salesCode}</TableCell>
                        <TableCell className="text-right tabular-nums">{r.bookings}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(r.sheetRevenue)} / {money(r.appRevenue)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(r.sheetProfit)} / {money(r.appProfit)}</TableCell>
                        <TableCell className="pr-4 text-right tabular-nums">{money(r.sheetCommission)} / {money(Math.round(r.appCommission))}</TableCell>
                      </TableRow>
                    ))}
                    {res.reconcile.length === 0 && <TableRow><TableCell colSpan={6} className="py-6 text-center text-muted-foreground">Không có booking</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </div>
            </div>

            <IssueList errors={errors.length} warnings={warns.length} showWarn={showWarn} setShowWarn={setShowWarn}>
              {shown.slice(0, 500).map((i, n) => (
                <li key={n} className="flex gap-2 px-4 py-1.5">
                  <span className={cn("shrink-0 font-mono text-xs leading-5", i.level === "error" ? "text-destructive" : "text-amber-700 dark:text-amber-400")}>
                    {i.sheet}{i.line ? `:${i.line}` : ""}
                  </span>
                  <span>{i.code && <span className="mr-1 font-mono text-xs">{i.code}</span>}{i.message}</span>
                </li>
              ))}
            </IssueList>
            {errors.length > 0 && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground"><AlertTriangle className="size-4" /> Dòng lỗi không có trong file mẫu — sửa trên sheet rồi chuyển lại, hoặc thêm tay vào file mẫu.</p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
