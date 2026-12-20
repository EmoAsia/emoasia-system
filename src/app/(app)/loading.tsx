import { Skeleton } from "@/components/ui/skeleton";

/** Khung chờ khi chuyển trang (hiện ngay lúc bấm link, trong lúc server dựng trang) */
export default function Loading() {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-6" role="status" aria-label="Đang tải">
      <Skeleton className="h-8 w-56" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20" />)}
      </div>
      <Skeleton className="h-10 w-full" />
      <div className="space-y-2">
        {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}
      </div>
    </div>
  );
}
