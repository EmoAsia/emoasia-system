import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { PanelSection } from "@/components/side-panel";
import { db } from "@/lib/data/repo";
import { partyText } from "@/lib/domain/guests";
import { diffDays, fmtDate } from "@/lib/domain/dates";
import { departureChecklist } from "@/lib/domain/ops";
import type { Booking, Lead, User } from "@/lib/domain/types";
import { canUseTasks, canEditTravellers, canMarkFinalConfirmation, canOperateBooking, isOpsTeam } from "@/lib/rbac";
import { bookingUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { TripActivity } from "../../_trip/activity";
import { OpsInfoDialog } from "./ops/ops-actions";
import { FinalConfirmationToggle, OpsOwnerSelect } from "./ops/ops-workflow";
import { OpsTodo } from "./ops/service-cells";
import { sql } from "@/lib/data/sql";
import { taskItem } from "@/lib/data/task-item";
import { taskBoard } from "@/lib/data/work-tasks";
import { tasksEnabled } from "@/lib/features";
import { PanelTasks } from "../../tasks/task-line";

/** Phần của panel phải có ở mọi mục trong booking: Việc cần làm (từ lúc gửi điều hành) · Internal notes · Khách & lưu ý */
export async function bookingPanel({ user, b, r, paid, awaiting, noteCount, today }: { user: User; b: Booking; r?: Lead; paid: number; awaiting: number; noteCount: number; today: string }): Promise<PanelSection[]> {
  const sent = b.opsStatus !== "NOT_SENT" && b.status !== "CANCELLED";
  const open = sent && b.opsStatus !== "COMPLETED" ? (await checklistOf(b, paid, awaiting, today)).filter((c) => !c.ok).length : 0;
  // Công việc gắn booking này mà người xem thấy được: có thì hiện cả khi chưa gửi điều hành (việc cần đặt sớm)
  const d = await db();
  const tasks = tasksEnabled(d.settings) && canUseTasks(user) ? (await taskBoard((await sql()).query, user, b)).open.map((t) => taskItem({ user, d }, t, false)) : [];
  return [
    ...(sent || tasks.length ? [{
      id: "todo", icon: "todo", label: "Việc cần làm", count: open + tasks.filter((t) => t.canEdit).length, tone: "warn",
      node: (
        <div className="space-y-4">
          {sent ? <DeparturePanel user={user} b={b} paid={paid} awaiting={awaiting} today={today} /> : <h2 className="text-sm font-semibold">Việc cần làm</h2>}
          {tasks.length > 0 && <PanelTasks tasks={tasks} today={today} />}
        </div>
      ),
    } satisfies PanelSection] : []),
    { id: "activity", icon: "activity", label: "Internal notes", count: noteCount, tone: "info", node: <TripActivity user={user} r={r} b={b} place="panel" /> },
    { id: "people", icon: "people", label: "Khách & lưu ý", notOnOverview: true, node: <GuestPanel user={user} b={b} r={r} /> },
  ];
}

async function checklistOf(b: Booking, paid: number, awaiting: number, today: string) {
  const d = await db();
  const supplierPaid = new Map<string, number>();
  for (const p of d.supplierPayments) supplierPaid.set(p.opsServiceId, (supplierPaid.get(p.opsServiceId) ?? 0) + p.amount);
  return departureChecklist({
    booking: b, paid, awaiting, supplierPaid, today,
    travellers: d.travellers.filter((t) => t.bookingId === b.id),
    flights: d.flights.filter((x) => x.bookingId === b.id),
    services: d.services.filter((s) => s.bookingId === b.id),
  });
}

/** Việc còn lại (chữ tự do) + checklist trước khởi hành, việc chưa xong lên trước */
export async function DeparturePanel({ user, b, paid, awaiting, today }: { user: User; b: Booking; paid: number; awaiting: number; today: string }) {
  const d = await db();
  const ops = canOperateBooking(user, b);
  const list = [...(await checklistOf(b, paid, awaiting, today))].sort((x, y) => Number(x.ok) - Number(y.ok));
  const left = diffDays(today, b.startDate);
  // Người đang phụ trách đã khoá / rời team vẫn hiện tên (không thì ô chọn hiện "Chưa phân công")
  const operators = d.users.filter((u) => isOpsTeam(u) || u.id === b.opsOwnerId).map((u) => ({ id: u.id, name: isOpsTeam(u) ? u.name : `${u.name} (không còn trong team Ops)` }));
  return (
    <div className="space-y-3 text-sm">
      <h2 className="font-semibold">Việc cần làm {left >= 0 && <span className="font-normal text-muted-foreground">· còn {left} ngày</span>}</h2>
      <OpsTodo bookingId={b.id} value={b.opsTodo} editable={ops && b.opsStatus === "IN_PROGRESS"} />
      <ul className="space-y-1.5">
        {list.map((c) => (
          <li key={c.key} className="flex items-center gap-2">
            <span className={c.ok ? "text-emerald-700" : "text-amber-700"} aria-label={c.ok ? "Xong" : "Chưa xong"}>{c.ok ? "✓" : "○"}</span>
            <span className={cn(c.ok && "text-muted-foreground")}>{c.label}{c.detail && <span className="text-xs text-muted-foreground"> ({c.detail})</span>}</span>
            {c.key === "final" && canMarkFinalConfirmation(user, b) && <span className="ml-auto shrink-0"><FinalConfirmationToggle bookingId={b.id} sent={!!b.finalConfirmationAt} /></span>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        Điều hành phụ trách
        <OpsOwnerSelect bookingId={b.id} value={b.opsOwnerId} options={operators} disabled={!ops} />
      </div>
    </div>
  );
}

async function GuestPanel({ user, b, r }: { user: User; b: Booking; r?: Lead }) {
  const d = await db();
  const fl = d.flights.filter((x) => x.bookingId === b.id).sort((x, y) => (x.depDate < y.depDate ? -1 : 1));
  const arr = fl.find((x) => x.direction === "ARRIVAL");
  const dep = fl.filter((x) => x.direction === "DEPARTURE").at(-1);
  const sent = b.opsStatus !== "NOT_SENT";
  const dm = (x?: string) => fmtDate(x).slice(0, 5);
  const note = r?.customerId ? d.customers.find((c) => c.id === r.customerId)?.note : undefined;
  const rows: [string, React.ReactNode][] = [
    ["Phone", b.phone ?? r?.phone ?? "—"],
    ["Email", <span key="e" className="break-all">{b.email ?? r?.email ?? "—"}</span>],
    ["Số khách", partyText(b)],
    ["Bay đến", arr ? `${arr.flightNo} ${arr.arrAirport} · ${dm(arr.arrDate)} ${arr.arrTime ?? ""}` : "—"],
    ["Bay về", dep ? `${dep.flightNo} ${dep.depAirport} · ${dm(dep.depDate)} ${dep.depTime ?? ""}` : "—"],
    ["Ăn uống", b.dietary || "—"],
    ["Lưu ý", b.otherNotes ? <span key="n" className="text-amber-700">{b.otherNotes}</span> : "—"],
    ...(note ? [["Ghi chú khách", <span key="cn" className="text-amber-700">{note}</span>] as [string, React.ReactNode]] : []),
    ...([["Chuyến bay", b.flightsInfo], ["Visa", b.visaInfo], ["VAT", b.vatNote]] as [string, string | undefined][]).filter(([, v]) => !!v),
    ...(sent ? [["BKK · Cut-off", `${b.bkkStatus ?? "—"} · ${fmtDate(b.cutOffDate) || "—"}`] as [string, string]] : []),
  ];
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">Khách & lưu ý</h2>
        {sent && canOperateBooking(user, b) && <OpsInfoDialog b={b} bkkOptions={[...new Set(["Booking", "Booked", ...d.bookings.map((x) => x.bkkStatus?.trim()).filter((x): x is string => !!x)])].sort()} />}
        <Button asChild size="sm" variant="ghost"><Link href={bookingUrl(b, "travellers")}>{canEditTravellers(user, b) ? "Sửa lưu ý" : "Danh sách khách"}</Link></Button>
      </div>
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1.5">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-words whitespace-pre-line">{v}</dd></div>)}
      </dl>
    </div>
  );
}
