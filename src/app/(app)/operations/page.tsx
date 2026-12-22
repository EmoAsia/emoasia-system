import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { allBookingViews, db, usersMap } from "@/lib/data/repo";
import { diffDays, todayISO } from "@/lib/domain/dates";
import { payRequestsData } from "@/lib/data/payment-requests";
import { supplierDeadlines } from "@/lib/domain/ops";
import { requestedByService } from "@/lib/domain/payment-request";
import { can, canSeeBooking, isOpsTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { OpsTable, type OpsRow } from "./ops-table";

export const metadata = { title: "Phiếu điều tour" };

export default async function OperationsPage() {
  const user = await requireUser();
  if (!can(user, "ops.view") || user.role === "SALES") notFound();
  const today = todayISO();
  const users = await usersMap();
  const d = await db();
  const tCount = new Map<string, number>();
  for (const t of d.travellers) tCount.set(t.bookingId, (tCount.get(t.bookingId) ?? 0) + 1);
  // Hạn NCC gần nhất của từng tour; khoản đã trả / đã đề nghị kế toán thì không nhắc
  const pr = await payRequestsData();
  const covered = requestedByService(pr.requests, pr.lines);
  for (const p of d.supplierPayments) covered.set(p.opsServiceId, (covered.get(p.opsServiceId) ?? 0) + p.amount);
  const servicesOf = new Map<string, typeof d.services>();
  for (const s of d.services) servicesOf.set(s.bookingId, [...(servicesOf.get(s.bookingId) ?? []), s]);
  const rows: OpsRow[] = (await allBookingViews(today))
    .filter((v) => v.booking.status !== "CANCELLED" && canSeeBooking(user, v.booking))
    .map(({ booking: b, finance: f }) => ({
      id: b.id,
      bookingNo: b.bookingNo,
      code: b.code,
      customerName: b.customerName,
      salesName: users.get(b.salesId)?.name ?? "",
      startDate: b.startDate,
      endDate: b.endDate,
      daysToStart: diffDays(today, b.startDate),
      pax: b.adults + b.children,
      travellers: tCount.get(b.id) ?? 0,
      opsStatus: b.opsStatus,
      bkk: b.bkkStatus ?? "",
      todo: b.opsTodo ?? "",
      pending: f.pendingServices,
      cost: f.cost,
      supplierDue: f.supplierDue,
      phase: f.ended ? "ENDED" : b.startDate <= today ? "RUNNING" : "UPCOMING",
      ownerId: b.opsOwnerId ?? "none",
      cutOffDate: b.cutOffDate ?? "",
      deadlines: b.opsStatus === "IN_PROGRESS" ? supplierDeadlines(servicesOf.get(b.id) ?? [], covered).map(({ kind, date, label }) => ({ kind, date, label })) : [],
      today,
      ownerName: b.opsOwnerId ? users.get(b.opsOwnerId)?.name ?? "" : "",
    }));
  const owners = d.users.filter((u) => isOpsTeam(u)).map((u) => ({ value: u.id, label: u.id === user.id ? `${u.name} (tôi)` : u.name }));
  return (
    <>
      <PageHeader title="Phiếu điều tour" />
      <PageBody>
        <OpsTable rows={rows} owners={owners} today={today} meId={user.id} />
      </PageBody>
    </>
  );
}
