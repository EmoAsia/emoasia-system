import Link from "next/link";
import { notFound } from "next/navigation";
import { citiesData } from "@/lib/data/cities";
import { formState, loadBookingForm } from "@/lib/data/booking-form";
import { db, getBooking, quoteParts, usersMap } from "@/lib/data/repo";
import { markTripRead } from "@/lib/data/notifications";
import { diffForm, diffSummary, type FormDiffRow, type FormField, type FormSnap } from "@/lib/domain/booking-form";
import { addDays, diffDays, fmtDate, vnDay } from "@/lib/domain/dates";
import { SERVICE_CATEGORY_LABEL, SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { extraDetail, requestQuantityText } from "@/lib/domain/ops";
import { programStart } from "@/lib/domain/trip-change";
import type { OpsService } from "@/lib/domain/types";
import { canRequestServices, canSeeBooking } from "@/lib/rbac";
import { bookingUrl } from "@/lib/trip-nav";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FormItemDialog, FormNoteBox, FormRowMenu, SendUpdateButton, type ItemDialogProps } from "./services-client";
import { LINE_BOX, Pill } from "@/components/lean";
import { SVC_TONE } from "../ops/service-tone";
import { PageActions } from "../booking-shell";

export const metadata = { title: "Booking form" };
export const dynamic = "force-dynamic";

/**
 * Booking form (D24): bản chụp dịch vụ không có giá — sales soạn, "Gửi điều hành" / "Gửi cập nhật" tạo bản v1, v2…
 * Sales xem bản nháp (nhãn ĐÃ SỬA / MỚI / BỎ so với bản đã gửi); điều hành / người khác xem bản đã gửi mới nhất,
 * thay đổi so với bản trước tô ngay trong bảng. `?v=N` xem lại 1 bản đã gửi.
 */
export default async function BookingFormPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ v?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const users = await usersMap();
  await markTripRead(user.id, { requestId: b.requestId, bookingId: b.id });
  const { items, versions } = await loadBookingForm(b.id);
  const { last, diff: draftDiff, pax: sentPax, unsent } = formState(items, versions, b);
  const edit = canRequestServices(user, b) && b.status !== "CANCELLED" && b.opsStatus !== "COMPLETED";
  const sent = b.opsStatus !== "NOT_SENT";
  const services = d.services.filter((s) => s.bookingId === b.id);
  const svcBy = new Map(services.filter((s) => s.formItemId).map((s) => [s.formItemId!, s]));
  const dialog: ItemDialogProps = { bookingId: b.id, start: b.startDate, end: b.endDate, regions: (await citiesData()).filter((c) => c.active).map((c) => c.nameVi), pax: b.adults + b.children };

  // Đang xem: nháp (người soạn) hoặc 1 bản đã gửi
  const wantV = Number(sp.v) || undefined;
  const viewVersion = wantV ? versions.find((v) => v.version === wantV) : !edit ? last : undefined;
  const isDraft = !viewVersion;
  const prevOfView = viewVersion ? versions.find((v) => v.version === viewVersion.version - 1) : undefined;
  const diff = isDraft ? draftDiff : diffForm(prevOfView?.items, viewVersion.items);
  const showLabels = isDraft ? !!last : !!prevOfView;
  const removedIds = new Set(items.filter((x) => x.removed).map((x) => x.id));
  const sentBy = (by?: string) => (by ? users.get(by)?.name : undefined);
  const booked = (s?: OpsService) => !!s && s.status !== "PENDING";

  const acceptedQuote = b.acceptedQuoteId ? d.quotes.find((q) => q.id === b.acceptedQuoteId) : undefined;
  // Ngày của chương trình → ngày thứ mấy của tour (khách đến sớm / muộn mà giữ dịch vụ thì hai số lệch nhau)
  const programOffset = diffDays(b.startDate, programStart(acceptedQuote, b));
  const programDays = acceptedQuote ? (await quoteParts([acceptedQuote.id])).quoteDays.map((x) => ({ ...x, dayNo: x.dayNo + programOffset })).sort((a, c) => a.dayNo - c.dayNo) : [];
  const tourDays = diffDays(b.startDate, b.endDate) + 1;

  return (
    <>
      <PageActions className={cn(LINE_BOX, "justify-between", isDraft && sent && last && unsent > 0 && "bg-amber-50 dark:bg-amber-950/40")}>
        <div className="min-w-0 text-sm">
          {isDraft ? (
            !sent ? (
              <span className="text-muted-foreground">Chưa gửi điều hành</span>
            ) : !last ? (
              <span className="text-muted-foreground">Chưa có bản đã gửi</span>
            ) : unsent > 0 ? (
              <span><b>{unsent} thay đổi chưa gửi</b><span className="text-muted-foreground"> · điều hành đang làm theo v{last.version}{sentPax !== undefined && ` cho ${sentPax} khách, booking nay ${b.adults + b.children} khách`}</span></span>
            ) : (
              <span className="text-muted-foreground">Đã gửi v{last.version} · {fmtDate(vnDay(last.sentAt))}{sentBy(last.sentById) ? ` · ${sentBy(last.sentById)}` : ""}</span>
            )
          ) : (
            <span>
              <b>Bản v{viewVersion.version}</b>
              <span className="text-muted-foreground"> · gửi {fmtDate(vnDay(viewVersion.sentAt))}{sentBy(viewVersion.sentById) ? ` · ${sentBy(viewVersion.sentById)}` : ""}{prevOfView ? ` · so với v${prevOfView.version}: ${diffSummary(diff.counts)}` : ""}</span>
            </span>
          )}
          {(versions.length > 1 || !isDraft) && versions.length > 0 && (
            <span className="ml-3 text-xs text-muted-foreground">
              Bản đã gửi:{" "}
              {versions.map((v, i) => (
                <span key={v.id}>
                  {i > 0 && " · "}
                  <Link href={`${bookingUrl(b, "services")}?v=${v.version}`} className={cn("underline-offset-2 hover:underline", viewVersion?.version === v.version && "font-semibold text-foreground")}>v{v.version}</Link>
                </span>
              ))}
              {edit && !isDraft && <> · <Link href={bookingUrl(b, "services")} className="underline-offset-2 hover:underline">Bản nháp</Link></>}
            </span>
          )}
        </div>
        {isDraft && edit && (
          <div className="flex items-center gap-2">
            <FormItemDialog {...dialog} />
            {sent && last && <SendUpdateButton bookingId={b.id} next={last.version + 1} disabled={unsent === 0} />}
          </div>
        )}
      </PageActions>

      {isDraft && sent && last && draftDiff.rows.some((r) => (r.kind === "CHANGED" || r.kind === "REMOVED") && booked(svcBy.get(r.item.id))) && (
        <p className={cn(LINE_BOX, "text-sm text-rose-700")}>Có dòng đã đặt với NCC bị đổi / bỏ — gửi xong, điều hành sẽ đổi / huỷ với NCC.</p>
      )}

      {isDraft && last && sentPax !== undefined && b.adults + b.children !== sentPax && (
        <p className={cn(LINE_BOX, "text-sm text-amber-700")}>Kiểm lại số phòng, loại xe cho {b.adults + b.children} khách trước khi gửi cập nhật.</p>
      )}

      {diff.rows.length === 0 && (!isDraft || programDays.length === 0) ? (
        <p className={cn(LINE_BOX, "py-8 text-center text-sm text-muted-foreground")}>{isDraft ? "Chưa có dịch vụ nào." : "Bản này không có dịch vụ."}</p>
      ) : (
        <div className="@container overflow-x-auto rounded-xl border bg-card">
          <Table className="@max-3xl:block">
            <TableHeader className="@max-3xl:hidden">
              <TableRow>
                <TableHead className="pl-4">Dịch vụ</TableHead>
                <TableHead className="w-28">Ngày</TableHead>
                <TableHead>Số lượng</TableHead>
                <TableHead>Ghi chú cho điều hành</TableHead>
                <TableHead>Đặt NCC</TableHead>
                {isDraft && edit && <TableHead className="w-10"><span className="sr-only">Thao tác</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody className="@max-3xl:block">
              {dayGroups(diff.rows, b.startDate, isDraft ? programDays.map((x) => x.dayNo) : []).map(([day, rows]) => [
                <TableRow key={`d-${day}`} className="hover:bg-transparent @max-3xl:block">
                  <TableCell colSpan={isDraft && edit ? 6 : 5} className="pt-4 pb-1 pl-4 @max-3xl:block @max-3xl:whitespace-normal text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    {day > 0 ? <>Ngày {day} · {dayLabel(addDays(b.startDate, day - 1))}{programDays.find((x) => x.dayNo === day)?.title && <span className="normal-case"> · <span className="text-foreground">{programDays.find((x) => x.dayNo === day)!.title}</span>{programDays.find((x) => x.dayNo === day)!.overnight && <span className="font-normal"> · nghỉ {programDays.find((x) => x.dayNo === day)!.overnight}</span>}</span>}{day > tourDays ? <span className="font-normal normal-case text-amber-700"> · ngoài ngày tour</span> : rows.length === 0 && <span className="font-normal normal-case text-amber-700"> · chưa có dịch vụ</span>}</> : day < 0 ? "Trước ngày đến" : "Chưa có ngày"}
                  </TableCell>
                </TableRow>,
                ...rows.map((r) => (
                <FormRow
                  key={`${r.kind}-${r.item.id}`}
                  r={r}
                  labels={showLabels}
                  svc={svcBy.get(r.item.id)}
                  received={sent && !!last?.items.some((x) => x.id === r.item.id)}
                  draft={isDraft}
                  menu={isDraft && edit ? <FormRowMenu dialog={dialog} s={r.item} removed={r.kind === "REMOVED" && removedIds.has(r.item.id)} /> : undefined}
                  showMenuCol={isDraft && edit}
                />
                )),
              ])}
            </TableBody>
          </Table>
        </div>
      )}

      <div className="max-w-3xl">
        {isDraft ? (
          <FormNoteBox bookingId={b.id} value={b.formNote} disabled={!edit} />
        ) : (
          viewVersion.note && (
            <div className="space-y-1 text-sm">
              <div className="font-medium">Ghi chú chung</div>
              <p className="whitespace-pre-line">{viewVersion.note}</p>
            </div>
          )
        )}
      </div>
    </>
  );
}

/** Gom dòng theo ngày của chuyến (ngày 1 = ngày đến); dòng không có ngày ở cuối */
function dayGroups(rows: FormDiffRow[], start: string, programDays: number[]): [number, FormDiffRow[]][] {
  // Ngày có trong chương trình mà chưa có dịch vụ vẫn hiện tiêu đề
  const m = new Map<number, FormDiffRow[]>(programDays.map((n) => [n, []]));
  for (const r of rows) {
    const k = r.item.date ? diffDays(start, r.item.date) + 1 : 0;
    const n = !r.item.date ? 0 : k > 0 ? k : -1;
    m.set(n, [...(m.get(n) ?? []), r]);
  }
  return [...m].sort((a, c) => (a[0] === 0 ? 1 : c[0] === 0 ? -1 : a[0] - c[0])); // -1: trước ngày đến
}

const WEEKDAY = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
function dayLabel(iso: string) {
  return `${WEEKDAY[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${fmtDate(iso).slice(0, 5)}`;
}

const LABEL: Record<FormDiffRow["kind"], { text: string; cls: string } | undefined> = {
  NEW: { text: "MỚI", cls: "text-emerald-700" },
  CHANGED: { text: "ĐÃ SỬA", cls: "text-amber-700" },
  REMOVED: { text: "BỎ", cls: "text-rose-700" },
  SAME: undefined,
};

/** Giá trị cũ của trường đã đổi (gạch ngang) */
function Old({ r, f, children }: { r: FormDiffRow; f: FormField[]; children: React.ReactNode }) {
  if (r.kind !== "CHANGED" || !r.fields.some((x) => f.includes(x))) return null;
  return <div className="text-xs text-muted-foreground line-through">{children}</div>;
}

function qty(x: FormSnap) {
  return requestQuantityText(x.category, x.quantity, x.date, x.checkOut);
}
function when(x: FormSnap) {
  return `${fmtDate(x.date).slice(0, 5) || "—"}${x.startTime ? ` ${x.startTime}` : ""}${x.checkOut ? ` → ${fmtDate(x.checkOut).slice(0, 5)}` : ""}`;
}

/** Khung hẹp: mỗi dòng thành thẻ — tên + menu, rồi ngày · số lượng, tình trạng đặt · NCC, ghi chú */
const CARD = "@max-3xl:grid @max-3xl:grid-cols-[auto_minmax(0,1fr)_auto] @max-3xl:gap-x-3 @max-3xl:gap-y-1 @max-3xl:px-4 @max-3xl:py-2.5 @max-3xl:*:p-0";

function FormRow({ r, labels, svc, received, draft, menu, showMenuCol }: { r: FormDiffRow; labels: boolean; svc?: OpsService; /** Đã có trong bản điều hành đang làm theo */ received: boolean; draft: boolean; menu?: React.ReactNode; showMenuCol: boolean }) {
  const x = r.item;
  const b = r.before;
  const lab = labels ? LABEL[r.kind] : undefined;
  const removed = r.kind === "REMOVED";
  // Dòng điều hành đã nhận mà không còn trên phiếu = điều hành đã bỏ
  const dropped = !svc && received && !removed;
  const bookedSvc = svc && svc.status !== "PENDING";
  return (
    <TableRow className={cn(CARD, labels && r.kind === "NEW" && "bg-emerald-50/60", labels && removed && "bg-rose-50/60")}>
      <TableCell className={cn("pl-4 align-top @max-3xl:order-1 @max-3xl:whitespace-normal", showMenuCol ? "@max-3xl:col-span-2" : "@max-3xl:col-span-full")}>
        <div className={cn("font-medium", removed && "text-muted-foreground line-through")}>
          {lab && <span className={cn("mr-2 text-[11px] font-semibold tracking-wide no-underline", lab.cls)}>{lab.text}</span>}
          {x.description}
        </div>
        <div className="text-xs text-muted-foreground">{[SERVICE_CATEGORY_LABEL[x.category], x.region, extraDetail(x)].filter(Boolean).join(" · ")}</div>
        {b && <Old r={r} f={["description", "category", "region", "detail"]}>{[b.description, b.region, extraDetail(b)].filter(Boolean).join(" · ")}</Old>}
        {draft && bookedSvc && (r.kind === "CHANGED" || removed) && (
          <div className="text-xs text-rose-700">Đã đặt với NCC — gửi xong, điều hành sẽ {removed ? "huỷ" : "đổi"}</div>
        )}
      </TableCell>
      <TableCell className={cn("align-top whitespace-nowrap @max-3xl:order-3", removed && "text-muted-foreground line-through")}>
        {when(x)}
        {b && <Old r={r} f={["date", "checkOut", "startTime"]}>{when(b)}</Old>}
      </TableCell>
      <TableCell className={cn("align-top whitespace-nowrap @max-3xl:order-3 @max-3xl:col-span-2", r.fields.includes("quantity") && "font-semibold", removed && "text-muted-foreground line-through")}>
        {qty(x)}
        {b && <Old r={r} f={["quantity"]}>{qty(b)}</Old>}
      </TableCell>
      <TableCell className={cn("max-w-72 align-top whitespace-pre-line empty:@max-3xl:hidden @max-3xl:order-5 @max-3xl:col-span-full @max-3xl:max-w-none @max-3xl:text-muted-foreground", removed && "text-muted-foreground")}>
        {x.note}
        {b && <Old r={r} f={["note"]}>{b.note || "(trống)"}</Old>}
      </TableCell>
      <TableCell className="align-top text-sm whitespace-nowrap @max-3xl:order-4 @max-3xl:col-span-full @max-3xl:flex @max-3xl:flex-wrap @max-3xl:items-center @max-3xl:gap-x-2 @max-3xl:whitespace-normal">
        {svc ? (
          <>
            <Pill tone={svc.pendingAction ? "red" : SVC_TONE[svc.status]}>
              {svc.pendingAction === "CHANGE" ? "Cần đổi" : svc.pendingAction === "CANCEL" ? "Cần huỷ" : SERVICE_STATUS_LABEL[svc.status]}
            </Pill>
            {svc.supplierName && <div className="text-xs text-muted-foreground">{svc.supplierName}</div>}
          </>
        ) : dropped ? (
          <Pill tone="red">Điều hành đã bỏ</Pill>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      {showMenuCol && <TableCell className="text-right align-top @max-3xl:order-2">{menu}</TableCell>}
    </TableRow>
  );
}
