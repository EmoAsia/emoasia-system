import { notFound } from "next/navigation";
import { getBooking } from "@/lib/data/repo";
import { canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { BookingShell } from "./booking-shell";

/** Khung chung của mọi mục trong booking — xem BookingShell */
export default async function BookingLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  return <BookingShell user={user} b={b}>{children}</BookingShell>;
}
