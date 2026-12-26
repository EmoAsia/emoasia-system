import Link from "next/link";
import { notFound } from "next/navigation";
import { chipCls } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { db } from "@/lib/data/repo";
import { fundOptionsOf, prepaidFunds } from "@/lib/data/funds";
import { supplierExtras } from "@/lib/data/suppliers";
import { serviceAmount } from "@/lib/domain/finance";
import { bookingContact, guideIdOf, payBank, payeeKey, paymentTermsLabel, supplierKey } from "@/lib/domain/suppliers";
import { addDays, todayISO } from "@/lib/domain/dates";
import { coverByGuide, guideCover } from "@/lib/domain/finance/guide";
import { missingInvoice, outstandingBySupplier, supplierOverpaid } from "@/lib/domain/supplier-ledger";
import { SupplierRefundList } from "../../_trip/supplier-refunds";
import { agingBySupplier, bankUnverified } from "@/lib/domain/supplier-alerts";
import { moneyShort } from "@/lib/format";
import { packRows } from "@/lib/pack-rows";
import { can, canEditOps, canManageFinance, canOperateBooking, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { InvoiceBoard } from "./invoice-board";
import { PayablesBoard, type PayGroup } from "./payables-client";
import { payRequestsData } from "@/lib/data/payment-requests";
import { isOpenRequest, requestedByService } from "@/lib/domain/payment-request";

export const metadata = { title: "Trả nhà cung cấp" };
export const dynamic = "force-dynamic";

/** Danh sách đang xem: mọi khoản · NCC có khoản quá hạn · NCC có khoản đến hạn 7 ngày tới · dịch vụ thiếu hoá đơn */
const VIEWS = ["", "late", "week", "inv"] as const;
type View = (typeof VIEWS)[number];

/** Trả NCC gộp theo nhà cung cấp (nhiều booking một lần) + theo dõi hoá đơn */
export default async function PayablesPage({ searchParams }: { searchParams: Promise<{ open?: string; all?: string; v?: string }> }) {
  const { open: openKey, all: showAll, v } = await searchParams;
  const pick: View = VIEWS.find((x) => x === v) ?? "";
  const user = await requireUser();
  if (!canEditOps(user) && !can(user, "finance.view_all")) notFound();
  const d = await db();
  const today = todayISO();
  // Ops: mặc định khoản của booking mình phụ trách (kèm số quá hạn, tuổi nợ), bấm Tất cả để xem cả công ty; kế toán / quản lý thấy hết
  const mineOnly = canEditOps(user) && !can(user, "ops.edit_all") && !canManageFinance(user), mine = mineOnly && !showAll;
  const visible = d.bookings.filter((b) => canSeeBooking(user, b) && (!mine || canOperateBooking(user, b))), seen = new Set(visible.map((b) => b.id));
  const ex = await supplierExtras();
  const pr = await payRequestsData();
  const requested = requestedByService(pr.requests, pr.lines);
  const supById = new Map(d.suppliers.map((x) => [x.id, x]));
  const services = d.services.filter((s) => seen.has(s.bookingId));
  const raw = outstandingBySupplier(services, d.supplierPayments, visible, (id) => supById.get(id), guideCover(d));
  const over = supplierOverpaid(services, d.supplierPayments, visible);
  const funds = fundOptionsOf(d, user), prepaid = prepaidFunds(d);
  // Tạm ứng guide đang chờ kế toán chi: dòng của guide coi như đang đề nghị, không đề nghị thêm lần nữa
  const lineOf = new Map(raw.flatMap((g) => g.items).map((i) => [i.service.id, i]));
  const openAdvance = pr.requests.filter((r) => r.kind === "ADVANCE" && isOpenRequest(r)).flatMap((r) => pr.lines.filter((l) => l.requestId === r.id).map((l) => ({ resourceId: r.resourceId, bookingId: l.bookingId, amount: l.amount })));
  for (const [id, n] of coverByGuide(services, (s) => (lineOf.get(s.id)?.due ?? 0) - (requested.get(s.id) ?? 0), openAdvance)) requested.set(id, (requested.get(id) ?? 0) + n);
  const groups: PayGroup[] = raw.map((g) => {
    const guideId = guideIdOf(g.key);
    const guide = guideId ? d.resources.find((x) => x.id === guideId) : undefined;
    const sup = guideId ? undefined : g.supplierId ? d.suppliers.find((x) => x.id === g.supplierId) : d.suppliers.find((x) => x.name.toLowerCase() === g.name.toLowerCase());
    const contact = sup ? bookingContact(ex.contactsOf.get(sup.id) ?? []) : undefined;
    const bank = sup ? payBank(ex.banksOf.get(sup.id) ?? []) : undefined;
    const bankText = bank ? `${bank.bankName} ${bank.accountNo}${bank.accountName ? ` (${bank.accountName})` : ""}${bank.verifiedAt ? "" : " — chưa xác minh"}` : sup?.bankInfo;
    return {
      key: g.key, name: g.name, phone: contact?.phone ?? sup?.phone ?? guide?.phone, bank: bankText, terms: sup ? paymentTermsLabel(sup) : undefined, depositPct: sup?.depositPct, total: g.total,
      bankUnverified: !!sup && bankUnverified(ex.banksOf.get(sup.id) ?? []),
      prepaid: g.supplierId && (prepaid.get(g.supplierId)?.balance ?? 0) > 0.5 ? prepaid.get(g.supplierId) : undefined, guideId,
      items: g.items.map((i) => ({
        canPay: canManageFinance(user) || canOperateBooking(user, i.booking),
        owner: d.users.find((u) => u.id === i.booking.opsOwnerId)?.name,
        serviceId: i.service.id, bookingId: i.booking.id, bookingNo: i.booking.bookingNo, code: i.booking.code, customer: i.booking.customerName, description: i.service.description,
        date: i.service.date, dueDate: i.dueDate, amount: i.amount, paid: i.paid, due: i.due, requested: requested.get(i.service.id) ?? 0, invoiceNo: i.service.invoiceNo, invoiceReceivedAt: i.service.invoiceReceivedAt, status: i.service.status,
      })),
    };
  });
  const all = raw.flatMap((g) => g.items);
  const sum = (xs: typeof all) => xs.reduce((t, x) => t + x.due, 0);
  const overdue = all.filter((x) => x.dueDate && x.dueDate < today);
  const week = all.filter((x) => x.dueDate && x.dueDate >= today && x.dueDate <= addDays(today, 7));
  const byId = new Map(visible.map((b) => [b.id, b]));
  const unsure = all.filter((x) => x.service.status !== "BOOKED" && x.service.status !== "ON_HOLD");
  const noInvoice = services.filter((s) => missingInvoice(s, byId.get(s.bookingId), today));
  const view = (to: View, everyone = !!showAll) => { const q = new URLSearchParams({ ...(everyone ? { all: "1" } : {}), ...(to ? { v: to } : {}) }).toString(); return `/operations/payables${q ? `?${q}` : ""}`; };
  // Nhiều quá hạn lên trước; mở từ hồ sơ NCC (?open=) thì luôn có NCC đó
  const aging = new Map(agingBySupplier(raw, today).map((a, i) => [a.key, { a, i }]));
  const soon = addDays(today, 7);
  const inView = (g: PayGroup) => (pick === "late" ? g.items.some((i) => !!i.dueDate && i.dueDate < today) : pick === "week" ? g.items.some((i) => !!i.dueDate && i.dueDate >= today && i.dueDate <= soon) : true);
  const shown = groups.filter(inView).sort((a, b) => aging.get(a.key)!.i - aging.get(b.key)!.i);
  const chips: [View, string, number][] = [["", "Khoản phải trả", all.length], ["late", "Quá hạn", overdue.length], ["week", "Đến hạn 7 ngày", week.length], ["inv", "Thiếu hoá đơn", noInvoice.length]];
  return (
    <>
      <PageHeader info={<>Hạn = hạn cọc NCC (tới khi đã trả đủ cọc), không thì theo điều khoản thanh toán của NCC (trả trước N ngày, sau N ngày, gộp cuối tháng…), chưa có điều khoản thì là ngày dùng dịch vụ. Tick sẵn khoản đã xác nhận và đến hạn trong 7 ngày. Điều hành chọn các khoản của một NCC (nhiều booking) rồi gửi kế toán một đề nghị thanh toán; kế toán lập lệnh và ghi đã chi ở Thu chi.</>} title="Trả nhà cung cấp" />
      <PageBody>
        {mineOnly && (
          <nav aria-label="Phạm vi" className="flex gap-1.5">
            <Link href={view(pick, false)} aria-current={mine ? "page" : undefined} className={chipCls(mine)}>Tôi phụ trách</Link>
            <Link href={view(pick, true)} aria-current={mine ? undefined : "page"} className={chipCls(!mine)}>Tất cả</Link>
          </nav>
        )}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Còn phải trả" value={moneyShort(sum(all))} hint={<>{raw.length} nhà cung cấp · {all.length} khoản{unsure.length > 0 && <> · chưa xác nhận {moneyShort(sum(unsure))}</>}</>} info="Gồm cả dịch vụ NCC chưa xác nhận (dự trù tiền ra), không gồm dịch vụ NCC từ chối và chi phí chuẩn của booking import." />
          <StatCard href={view("late")} label="Quá hạn" value={moneyShort(sum(overdue))} tone={overdue.length ? "bad" : "good"} hint={`${overdue.length} khoản`} />
          <StatCard href={view("week")} label="Đến hạn 7 ngày tới" value={moneyShort(sum(week))} tone={week.length ? "warn" : undefined} hint={`${week.length} khoản`} />
          <StatCard href={view("inv")} label="Thiếu hoá đơn" value={noInvoice.length} tone={noInvoice.length ? "warn" : "good"} hint="dịch vụ đã dùng" info="Dịch vụ đã xác nhận, đã dùng xong mà chưa nhận hoá đơn. Không tính guide, khách tự đặt, phí huỷ, dịch vụ ghi Không VAT." />
        </div>
        <nav aria-label="Danh sách" className="flex flex-wrap gap-1.5">
          {chips.map(([to, label, n]) => <Link key={to} href={view(to)} scroll={false} aria-current={pick === to ? "page" : undefined} className={chipCls(pick === to, to === "late" && n > 0)}>{label}<b>{n}</b></Link>)}
        </nav>
        {pick === "inv" ? (
          <InvoiceBoard today={today} rows={noInvoice.map((s) => { const b = byId.get(s.bookingId)!; return { id: s.id, key: payeeKey(s) ?? `name:${supplierKey(s.supplierName ?? "")}`, supplier: s.supplierName ?? "Chưa có nhà cung cấp", bookingId: b.id, bookingNo: b.bookingNo, customer: b.customerName, description: s.description, date: s.checkOut ?? s.date!, amount: serviceAmount(s), canEdit: canManageFinance(user) || canOperateBooking(user, b) }; })} />
        ) : <>
        <SupplierRefundList d={d} user={user} rows={over} funds={funds} today={today} showBooking />
        <PayablesBoard key={pick} heads={shown.map(({ items: _, ...h }) => ({ ...h, aging: aging.get(h.key)!.a }))} items={packRows(shown.flatMap((g, i) => g.items.map((x) => ({ ...x, g: i }))))} empty={pick ? "Không có khoản nào" : "Không còn khoản nào phải trả nhà cung cấp"} today={today} canPay={canEditOps(user) || canManageFinance(user)} direct={canManageFinance(user)} openKey={openKey} funds={funds} methods={d.settings.paymentMethods} />
        </>}
      </PageBody>
    </>
  );
}
