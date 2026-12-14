import {
  BOOKING_STATUS_LABEL, OPS_STATUS_LABEL, REQUEST_STATUS_LABEL, SERVICE_STATUS_LABEL,
} from "@/lib/domain/labels";
import type { BookingStatus, OpsStatus, RequestStatus, ServiceStatus } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

// D25: trạng thái = chấm màu + chữ (không badge nền)
const tone = {
  gray: "bg-stone-400",
  blue: "bg-sky-600",
  amber: "bg-amber-600",
  green: "bg-emerald-600",
  red: "bg-rose-600",
  violet: "bg-violet-600",
} as const;
type Tone = keyof typeof tone;

export function ToneBadge({ t, children, className }: { t: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm whitespace-nowrap", t === "red" ? "text-rose-700" : "text-foreground", className)}>
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", tone[t])} />
      {children}
    </span>
  );
}

const REQ: Record<RequestStatus, Tone> = { NEW: "blue", CONTACTED: "violet", QUOTED: "amber", FOLLOW_UP: "amber", WON: "green", LOST: "gray" };
const BKG: Record<BookingStatus, Tone> = { PENDING: "amber", RECEIVED: "blue", DONE: "green", CANCELLED: "gray" };
const OPS: Record<OpsStatus, Tone> = { NOT_SENT: "gray", IN_PROGRESS: "amber", COMPLETED: "green" };
const SVC: Record<ServiceStatus, Tone> = { PENDING: "amber", REQUESTED: "blue", ON_HOLD: "violet", WAITLIST: "amber", BOOKED: "green", DECLINED: "red", CANCELLED: "gray" };

export const RequestStatusBadge = ({ s }: { s: RequestStatus }) => <ToneBadge t={REQ[s]}>{REQUEST_STATUS_LABEL[s]}</ToneBadge>;
export const BookingStatusBadge = ({ s }: { s: BookingStatus }) => <ToneBadge t={BKG[s]}>{BOOKING_STATUS_LABEL[s]}</ToneBadge>;
export const OpsStatusBadge = ({ s }: { s: OpsStatus }) => <ToneBadge t={OPS[s]}>{OPS_STATUS_LABEL[s]}</ToneBadge>;
export const ServiceStatusBadge = ({ s }: { s: ServiceStatus }) => <ToneBadge t={SVC[s]}>{SERVICE_STATUS_LABEL[s]}</ToneBadge>;

export function FollowUpAlert({ date, today }: { date?: string; today: string }) {
  if (!date) return <ToneBadge t="gray">Chưa đặt lịch</ToneBadge>;
  if (date < today) return <ToneBadge t="red">Quá hạn</ToneBadge>;
  if (date === today) return <ToneBadge t="amber">Hôm nay</ToneBadge>;
  return <ToneBadge t="blue">Sắp tới</ToneBadge>;
}

/** Lead (chưa chốt booking) / Khách hàng (đã có booking không huỷ) */
export function CustomerKindBadge({ kind, className }: { kind: "LEAD" | "CUSTOMER"; className?: string }) {
  return <ToneBadge t={kind === "CUSTOMER" ? "green" : "amber"} className={className}>{kind === "CUSTOMER" ? "Khách hàng" : "Lead"}</ToneBadge>;
}
