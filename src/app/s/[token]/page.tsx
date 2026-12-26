import { notFound } from "next/navigation";
import { ServiceStatusBadge } from "@/components/status-badge";
import { markSupplierViewed } from "@/app/actions/ops";
import { isOutsideVisitor } from "@/lib/data/program-views";
import { db } from "@/lib/data/repo";
import { paxNote } from "@/lib/domain/guests";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { serviceQtyText } from "@/lib/domain/ops";
import { ReplyForm } from "./reply-form";

export const metadata = { title: "Yêu cầu đặt dịch vụ", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Link riêng gửi nhà cung cấp: xem yêu cầu và trả lời từng dịch vụ (không cần tài khoản, không có giá bán) */
export default async function SupplierRequestPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-zA-Z2-9]{24}$/.test(token)) notFound();
  const d = await db();
  const req = d.supplierRequests.find((x) => x.token === token);
  if (!req) notFound();
  const b = d.bookings.find((x) => x.id === req.bookingId);
  if (!b) notFound();
  if (await isOutsideVisitor()) await markSupplierViewed(token);
  const services = d.services.filter((s) => s.supplierRequestId === req.id);
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  const operator = d.users.find((u) => u.id === (b.opsOwnerId ?? req.createdById));
  const closed = b.status === "CANCELLED" || b.opsStatus === "COMPLETED";
  return (
    <main className="mx-auto [overflow-wrap:anywhere] max-w-2xl space-y-4 px-4 py-6">
      <header className="space-y-1">
        <p className="text-sm font-semibold tracking-wide text-primary">EmoAsia Travel</p>
        <h1 className="text-2xl font-semibold">Yêu cầu đặt dịch vụ · {req.supplierName}</h1>
        <p className="text-sm text-muted-foreground">
          Đoàn <b className="text-foreground">{b.customerName}</b> · code <span className="font-mono">{b.code}</span> · {b.adults + b.children} khách{paxNote(b) && ` (${paxNote(b)})`} · {fmtDate(b.startDate)} → {fmtDate(b.endDate)}
        </p>
        {operator && <p className="text-sm text-muted-foreground">Điều hành: {operator.name}{operator.whatsapp && <> · {operator.whatsapp}</>}{operator.email && <> · {operator.email}</>}</p>}
      </header>
      {closed && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">Đoàn này đã {b.status === "CANCELLED" ? "huỷ" : "chốt điều hành"} — anh/chị không cần trả lời qua link nữa. Vui lòng liên hệ điều hành nếu có thay đổi.</p>}
      {!closed && services.length === 0 && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">Yêu cầu này không còn dịch vụ nào (đã gửi lại bằng link mới hoặc đã đổi) — anh/chị xem tin mới nhất hoặc liên hệ điều hành.</p>}
      {services.map((s) => (
        <section key={s.id} className="space-y-3 rounded-xl border bg-background p-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-medium">{s.description}</h2>
              <p className="text-sm text-muted-foreground">
                {fmtDate(s.date)}{s.checkOut && <> → {fmtDate(s.checkOut)}</>}
                {s.detail && <> · {s.detail}</>} · {serviceQtyText(s)}
              </p>
              {s.note && <p className="text-sm">Ghi chú: {s.note}</p>}
            </div>
            <ServiceStatusBadge s={s.status} />
          </div>
          {s.bookingRef && <p className="text-sm">Mã đặt chỗ: <b>{s.bookingRef}</b></p>}
          {!closed && s.status !== "CANCELLED" && <ReplyForm token={token} serviceId={s.id} defaultRef={s.bookingRef} booked={s.status === "BOOKED"} />}
        </section>
      ))}
      {!closed && b.endDate >= todayISO() && travellers.length > 0 && (
        <section className="rounded-xl border bg-background p-4 text-sm">
          <h2 className="mb-1 font-medium">Danh sách khách</h2>
          <ol className="list-decimal pl-5">{travellers.map((t) => <li key={t.id}>{t.name}</li>)}</ol>
          {b.dietary && <p className="mt-2">Ăn uống: {b.dietary}</p>}
        </section>
      )}
    </main>
  );
}
