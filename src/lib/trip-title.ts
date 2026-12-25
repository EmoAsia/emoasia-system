import "server-only";
import type { Metadata } from "next";
import { getBooking, getRequest } from "@/lib/data/repo";
import { canSeeBooking, canSeeRequest } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

/** Tiêu đề tab trình duyệt: "Phiếu điều tour · Emma Carter · EmoAsia" — mở nhiều booking cùng lúc vẫn phân biệt được */
const named = (name: string): Metadata => ({ title: { default: name, template: `%s · ${name} · EmoAsia` } });

export async function bookingTitle(id: string): Promise<Metadata> {
  const [user, b] = await Promise.all([currentUser(), getBooking(id)]);
  return user && b && canSeeBooking(user, b) ? named(b.customerName) : {};
}

export async function requestTitle(id: string): Promise<Metadata> {
  const [user, r] = await Promise.all([currentUser(), getRequest(id)]);
  return user && r && canSeeRequest(user, r) ? named(r.customerName) : {};
}
