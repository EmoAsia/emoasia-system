import { AddAgencyDialog } from "./[id]/customer-actions";
import { isSale } from "@/lib/domain/booking-state";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { rowsOf } from "@/lib/data/core-cache";
import { tripsOfProfile } from "@/lib/data/customers";
import { computeView, db } from "@/lib/data/repo";
import { customerKind, duplicateContacts } from "@/lib/domain/customer";
import { todayISO } from "@/lib/domain/dates";
import { vnDay } from "@/lib/inbox";
import { lastChatByRequest } from "@/lib/integrations/leads";
import { packRows } from "@/lib/pack-rows";
import { canEditCustomer, canMergeCustomers, canSeeBooking, canSeeTrip, canViewCustomers } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { CustomersTable, type CustomerRow } from "./customers-table";

export const metadata = { title: "Khách hàng" };

export default async function CustomersPage() {
  const user = await requireUser();
  if (!canViewCustomers(user)) notFound();
  const [d, chats] = await Promise.all([db(), lastChatByRequest()]);
  const today = todayISO();
  const manages = canMergeCustomers(user);
  const dup = manages ? duplicateContacts(d.customers) : undefined;
  const rows: CustomerRow[] = [];
  for (const c of d.customers) {
    const all = tripsOfProfile(d, c);
    const trips = all.filter((t) => canSeeTrip(user, t.r, t.b));
    // Chỉ thấy khách của các chuyến mình được xem; người chia sales thấy cả hồ sơ chưa có chuyến (để sửa / gộp / xoá)
    if (!trips.length && !c.agency && !(manages && !all.length)) continue;
    const bookings = trips.flatMap((t) => (t.b && isSale(t.b) ? [t.b] : []));
    // Liên hệ gần nhất: nhận request, follow-up, tin nhắn từ app, chat Pancake — cái nào sau cùng
    const contacts = trips.flatMap(({ r, b }) => !r ? [b?.closedAt] : [
      r.receivedAt, chats.get(r.id), ...rowsOf(d.followUps, "requestId", r.id).map((f) => f.date), ...rowsOf(d.messageLogs, "requestId", r.id).map((m) => vnDay(m.createdAt)),
    ]).filter((x): x is string => !!x && x <= today);
    rows.push({
      id: c.id,
      name: c.name,
      phone: c.phone ?? "",
      email: c.email ?? "",
      nationality: c.nationality ?? "",
      requests: trips.length,
      bookings: bookings.length,
      agency: !!c.agency,
      kind: customerKind(all.flatMap((t) => (t.b ? [t.b] : []))),
      revenue: bookings.reduce((t, b) => t + (canSeeBooking(user, b) ? computeView(d, b, today).finance.price : 0), 0),
      lastAt: contacts.sort().at(-1) ?? "",
      firstAt: trips.map((t) => t.r?.receivedAt ?? t.b!.closedAt).sort()[0] ?? "",
      lastTrip: bookings.map((b) => b.endDate).sort().at(-1) ?? "",
      duplicate: !!dup?.has(c.id),
    });
  }
  return (
    <>
      <PageHeader
        info={<>Khách được gộp tự động theo số điện thoại hoặc email. <b className="text-foreground">Lead</b> = chưa chốt booking nào;{" "}
          <b className="text-foreground">Khách hàng</b> = đã có ít nhất 1 booking chốt (không tính booking huỷ, giữ chỗ).</>}
        title="Khách hàng"
        actions={canEditCustomer(user) && <AddAgencyDialog />}
      />
      <PageBody>
        <CustomersTable packed={packRows(rows)} today={today} />
      </PageBody>
    </>
  );
}
