"use client";

import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { previewImport, runImport, type ImportPreview, type ImportResult } from "@/app/actions/import";
import { Field } from "@/components/form-field";
import { StatCard } from "@/components/stat-card";
import { ToneBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ImportDbState } from "@/lib/import/write";
import { BOOKING_STATUS_LABEL, REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import type { BookingStatus, RequestStatus } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

const FILES = [
  { name: "requests", label: "Manage Requests › All Requests", hint: "Bắt buộc (hoặc All Bookings)" },
  { name: "followUps", label: "Manage Requests › Follow up 2026", hint: "Ngày follow-up + trạng thái request" },
  { name: "bookings", label: "Manage Bookings › All Bookings", hint: "Booking, cọc, chi phí chuẩn, hoa hồng" },
  { name: "opsList", label: "LIST OF BOOKINGS › 2026", hint: "Trạng thái điều hành, cut-off, ghi chú" },
] as const;

export function ImportClient({ state }: { state: ImportDbState }) {
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [pending, start] = useTransition();
  const [filter, setFilter] = useState<"all" | "error" | "warn">("error");

  const run = (kind: "preview" | "import") =>
    start(async () => {
      const fd = new FormData(form.current!);
      const r = kind === "preview" ? await previewImport(fd) : await runImport(fd);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      if (kind === "preview") {
        setPreview(r as ImportPreview);
        setResult(null);
        toast.success("Đã chạy thử — chưa ghi gì vào database");
      } else {
        setResult(r as ImportResult);
        toast.success("Đã nhập dữ liệu");
      }
    });

  const issues = preview?.issues.filter((i) => filter === "all" || i.level === filter) ?? [];
  const exportIssues = () => {
    if (!preview) return;
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = "﻿" + [["Mức", "Sheet", "Dòng", "Code", "Vấn đề"], ...preview.issues.map((i) => [i.level === "error" ? "Lỗi" : "Cảnh báo", i.sheet, i.line ?? "", i.code ?? "", i.message])]
      .map((r) => r.map(esc).join(","))
      .join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "bao-cao-import.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>1. Tải file CSV từ Google Sheets</CardTitle>
          <CardDescription>
            Mở từng sheet → chọn đúng tab → <b>File › Download › Comma Separated Values (.csv)</b>. File chỉ được đọc trên server khi bấm nút, không lưu lại.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form ref={form} className="grid gap-4 md:grid-cols-2" onSubmit={(e) => e.preventDefault()}>
            {FILES.map((f) => (
              <Field key={f.name} label={f.label} htmlFor={`f-${f.name}`} hint={f.hint}>
                <Input id={`f-${f.name}`} name={f.name} type="file" accept=".csv,text/csv" onChange={() => setPreview(null)} />
              </Field>
            ))}
            <Field label="Lấy dữ liệu từ ngày" htmlFor="f-from" hint="Request nhận từ ngày này; booking chốt hoặc kết thúc từ ngày này (và mọi tour chưa kết thúc)">
              <Input id="f-from" name="from" type="date" defaultValue="2026-01-01" onChange={() => setPreview(null)} />
            </Field>
            <div className="flex items-end">
              <Button type="button" variant="outline" disabled={pending} onClick={() => run("preview")}>
                <FileSpreadsheet /> {pending && !preview ? "Đang đọc…" : "Chạy thử (không ghi gì)"}
              </Button>
            </div>

            {preview && (
              <div className="col-span-full space-y-3 rounded-lg border p-4">
                <div className="font-medium">3. Nhập vào database</div>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="wipeDemo" className="mt-1" defaultChecked={state.importedRequests === 0 && state.otherRequests > 0} />
                  <span>
                    Xoá dữ liệu mẫu trước khi nhập: {state.otherRequests} request, {state.otherBookings} booking, {state.otherCustomers} khách không do import tạo,
                    {" "}{state.notesOnOther} ghi chú nội bộ và {state.hrEmployees} hồ sơ nhân sự. <b>Không thể hoàn tác.</b> Tài khoản đăng nhập giữ nguyên.
                  </span>
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="confirm" className="mt-1" />
                  <span>
                    Tôi đã xem báo cáo lỗi và bảng đối chiếu. Dòng lỗi sẽ bị bỏ qua.
                    {state.importedRequests + state.importedBookings > 0 && ` Phần đã import lần trước (${state.importedRequests} request, ${state.importedBookings} booking${state.notesOnImported ? `, kèm ${state.notesOnImported} ghi chú nội bộ trên đó` : ""}) sẽ được xoá và nhập lại.`}
                  </span>
                </label>
                <Button type="button" disabled={pending} onClick={() => confirm("Nhập dữ liệu vào database?") && run("import")}>
                  <Upload /> {pending ? "Đang nhập…" : `Nhập ${preview.counts.requests} request, ${preview.counts.bookings} booking`}
                </Button>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {result && (
        <Alert>
          <CheckCircle2 />
          <AlertTitle>Đã nhập xong</AlertTitle>
          <AlertDescription>
            {result.requests} request · {result.followUps} follow-up · {result.bookings} booking · {result.customers} khách hàng.
            {result.placeholderUsers.length > 0 && ` Đã tạo tài khoản tạm (đã khoá) cho: ${result.placeholderUsers.join(", ")} — vào Quản trị › Người dùng để sửa tên/email và mở khoá.`}
          </AlertDescription>
        </Alert>
      )}

      {preview && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Request sẽ nhập" value={preview.counts.requests} hint={`${preview.skipped.requests} dòng ngoài phạm vi / lỗi · ${preview.counts.customers} khách`} />
            <StatCard label="Booking sẽ nhập" value={preview.counts.bookings} hint={`${preview.skipped.bookings} dòng ngoài phạm vi / lỗi`} />
            <StatCard label="Lỗi (bỏ qua dòng)" value={preview.errors} tone={preview.errors ? "bad" : "good"} />
            <StatCard label="Cảnh báo" value={preview.warnings} tone={preview.warnings ? "warn" : "good"} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Trạng thái sau khi nhập</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <div className="flex flex-wrap gap-2">
                  {Object.entries(preview.counts.byStatus).map(([s, n]) => (
                    <ToneBadge key={s} t="gray">{REQUEST_STATUS_LABEL[s as RequestStatus] ?? s}: {n}</ToneBadge>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(preview.counts.bookingByStatus).map(([s, n]) => (
                    <ToneBadge key={s} t="blue">Booking {BOOKING_STATUS_LABEL[s as BookingStatus] ?? s}: {n}</ToneBadge>
                  ))}
                </div>
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                  {preview.assumptions.map((a) => <li key={a}>{a}</li>)}
                </ul>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>2. Mã sales → tài khoản</CardTitle>
                <CardDescription>Gắn qua &quot;Mã sales&quot; trong Quản trị › Người dùng. Mã chưa gắn sẽ có tài khoản tạm đã khoá.</CardDescription>
              </CardHeader>
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-6">Mã</TableHead>
                      <TableHead>Tài khoản</TableHead>
                      <TableHead className="text-right">Request</TableHead>
                      <TableHead className="pr-6 text-right">Booking</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.salesCodes.map((s) => (
                      <TableRow key={s.code}>
                        <TableCell className="px-6 font-mono text-xs">{s.code}</TableCell>
                        <TableCell>{s.userName ?? <ToneBadge t="amber">Chưa gắn</ToneBadge>}</TableCell>
                        <TableCell className="text-right tabular-nums">{s.requests}</TableCell>
                        <TableCell className="pr-6 text-right tabular-nums">{s.bookings}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Đối chiếu với sheet (theo tháng kết thúc tour × sales)</CardTitle>
              <CardDescription>Dòng tô vàng: lệch quá 1.000đ giữa sheet và số app sẽ tính sau khi nhập.</CardDescription>
            </CardHeader>
            <CardContent className="max-h-[28rem] overflow-auto px-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-6">Tháng</TableHead>
                    <TableHead>Sales</TableHead>
                    <TableHead className="text-right">Booking</TableHead>
                    <TableHead className="text-right">Doanh thu sheet / app</TableHead>
                    <TableHead className="text-right">Lợi nhuận sheet / app</TableHead>
                    <TableHead className="pr-6 text-right">Hoa hồng sheet / app</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.reconcile.map((r) => (
                    <TableRow key={`${r.month}${r.salesCode}`} className={cn(r.diff && "bg-amber-50 dark:bg-amber-950/30")}>
                      <TableCell className="px-6">{r.month}</TableCell>
                      <TableCell className="font-mono text-xs">{r.salesCode}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.bookings}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.sheetRevenue)} / {money(r.appRevenue)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.sheetProfit)} / {money(r.appProfit)}</TableCell>
                      <TableCell className="pr-6 text-right tabular-nums">{money(r.sheetCommission)} / {money(Math.round(r.appCommission))}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><AlertTriangle className="size-4" /> Báo cáo lỗi</CardTitle>
              <CardDescription>Sửa trên Google Sheets, tải lại CSV và chạy thử lại. Lỗi = dòng bị bỏ qua; cảnh báo = vẫn nhập.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {(["error", "warn", "all"] as const).map((f) => (
                  <Button key={f} size="sm" variant={filter === f ? "default" : "outline"} onClick={() => setFilter(f)}>
                    {f === "error" ? `Lỗi (${preview.errors})` : f === "warn" ? `Cảnh báo (${preview.warnings})` : "Tất cả"}
                  </Button>
                ))}
                <Button size="sm" variant="outline" onClick={exportIssues} className="ml-auto"><Download /> Tải báo cáo (CSV)</Button>
              </div>
              <div className="max-h-[28rem] overflow-auto rounded border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Sheet</TableHead>
                      <TableHead className="text-right">Dòng</TableHead>
                      <TableHead>Code</TableHead>
                      <TableHead>Vấn đề</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {issues.slice(0, 500).map((i, k) => (
                      <TableRow key={k}>
                        <TableCell className="whitespace-nowrap">
                          <ToneBadge t={i.level === "error" ? "red" : "amber"}>{i.sheet}</ToneBadge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{i.line}</TableCell>
                        <TableCell className="font-mono text-xs">{i.code}</TableCell>
                        <TableCell className="text-sm">{i.message}</TableCell>
                      </TableRow>
                    ))}
                    {issues.length === 0 && (
                      <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">Không có</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
              {issues.length > 500 && <p className="text-xs text-muted-foreground">Hiện 500/{issues.length} dòng — tải CSV để xem đủ.</p>}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
