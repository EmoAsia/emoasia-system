import { Badge } from "@/components/ui/badge";
import {
  BOOKING_STATUS_LABEL, OPS_STATUS_LABEL, REQUEST_STATUS_LABEL, SERVICE_STATUS_LABEL,
} from "@/lib/domain/labels";
import type { BookingStatus, OpsStatus, RequestStatus, ServiceStatus } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

const tone = {
  gray: "bg-muted text-muted-foreground border-transparent",
  blue: "bg-sky-100 text-sky-800 border-transparent dark:bg-sky-950 dark:text-sky-200",
  amber: "bg-amber-100 text-amber-800 border-transparent dark:bg-amber-950 dark:text-amber-200",
  green: "bg-emerald-100 text-emerald-800 border-transparent dark:bg-emerald-950 dark:text-emerald-200",
  red: "bg-rose-100 text-rose-800 border-transparent dark:bg-rose-950 dark:text-rose-200",
  violet: "bg-violet-100 text-violet-800 border-transparent dark:bg-violet-950 dark:text-violet-200",
} as const;
type Tone = keyof typeof tone;

export function ToneBadge({ t, children, className }: { t: Tone; children: React.ReactNode; className?: string }) {
  return <Badge variant="outline" className={cn("font-medium", tone[t], className)}>{children}</Badge>;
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
