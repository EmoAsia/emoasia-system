"use client";

import { useSelectedLayoutSegments } from "next/navigation";
import { TripSubTabs, TripTabs } from "@/components/trip-tabs";
import { bookingActiveKey, bookingSectionLabel, type TripNavItem } from "@/lib/trip-nav";

/** Hàng mục + mục con của booking: mục đang mở lấy theo địa chỉ (khung chung giữ nguyên khi chuyển mục) */
export function BookingNav({ items }: { items: TripNavItem[] }) {
  const active = bookingActiveKey(useSelectedLayoutSegments());
  return (
    <>
      <TripTabs items={items} active={active} />
      <TripSubTabs items={items} active={active} />
    </>
  );
}

/** Tên mục đang mở trên đầu trang */
export function BookingSectionTitle() {
  return <>{bookingSectionLabel(useSelectedLayoutSegments())}</>;
}
