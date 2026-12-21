"use client";

import { MessageSquare } from "lucide-react";
import { useSelectedLayoutSegments } from "next/navigation";
import { TripSubTabs, TripTabs } from "@/components/trip-tabs";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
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

/**
 * Nút "Hoạt động" ở đầu trang: mở ngăn bên với ghi chú nội bộ + nhật ký.
 * Tổng quan đã có cột Hoạt động → nút chỉ cuộn tới cột đó.
 */
export function ActivitySheetButton({ count, children, overview: overviewProp }: {
  count?: number;
  children: React.ReactNode;
  /** Trang không theo đường dẫn booking (request): tự báo đang ở Tổng quan hay không */
  overview?: boolean;
}) {
  const segOverview = bookingActiveKey(useSelectedLayoutSegments()) === "overview";
  const overview = overviewProp ?? segOverview;
  const label = <><MessageSquare /> Hoạt động{count ? <span className="ml-0.5 rounded-full bg-primary/15 px-1.5 text-[11px] text-primary tabular-nums">{count}</span> : null}</>;
  // Tổng quan: cột Hoạt động có sẵn trong trang → nút cuộn tới đó (đầu trang giống hệt các mục khác)
  if (overview) return <Button asChild variant="outline" size="sm"><a href="#activity">{label}</a></Button>;
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm">{label}</Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-md">
        <SheetHeader className="sr-only">
          <SheetTitle>Hoạt động</SheetTitle>
          <SheetDescription>Ghi chú nội bộ và nhật ký của booking</SheetDescription>
        </SheetHeader>
        <div className="p-3 [&_#activity]:border-0 [&_#activity]:shadow-none">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
