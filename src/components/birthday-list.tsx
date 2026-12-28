"use client";

import { Cake, Check } from "lucide-react";
import { toast } from "sonner";
import { setBirthdayDone } from "@/app/actions/bookings";
import { Button } from "@/components/ui/button";
import { useRun } from "@/components/use-run";
import { fmtDate } from "@/lib/domain/dates";
import type { TripBirthday } from "@/lib/domain/birthday";

/** Sinh nhật khách trong ngày tour (phiếu điều tour): bấm Xong khi đã chuẩn bị → hết nhắc ở Việc cần làm */
export function BirthdayList({ bookingId, items, editable }: { bookingId: string; items: TripBirthday[]; editable: boolean }) {
  const [pending, start] = useRun();
  if (!items.length) return null;
  const set = (x: TripBirthday, done: boolean) => start(async () => {
    const r = await setBirthdayDone(bookingId, x.travellerId, done ? x.date : null);
    if (r.error) toast.error(r.error);
  });
  return (
    <section className="rounded-lg border bg-card px-4 py-2.5 text-sm" aria-labelledby="birthdays">
      <h2 id="birthdays" className="flex items-center gap-1.5 font-semibold"><Cake className="size-4 text-rose-600" /> Sinh nhật trong tour</h2>
      <ul>
        {items.map((x) => (
          <li key={`${x.travellerId}-${x.date}`} className="flex flex-wrap items-center gap-x-2 py-0.5">
            <span><b className="font-medium">{fmtDate(x.date).slice(0, 5)}</b> (Ngày {x.day}) · {x.name} · {x.age} tuổi</span>
            {x.done && <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><Check className="size-3.5" /> Đã chuẩn bị</span>}
            {editable && <Button type="button" variant="ghost" size="sm" className="h-7 px-2 print:hidden" disabled={pending} aria-label={`${x.done ? "Bỏ xong" : "Xong"}: sinh nhật ${x.name}`} onClick={() => set(x, !x.done)}>{x.done ? "Bỏ xong" : "Xong"}</Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
