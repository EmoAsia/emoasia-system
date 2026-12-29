"use client";

import { forChannel, type Channel } from "@/lib/domain/channel";
import { InfoTip } from "@/components/info-tip";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { durationCode, durationLabel, tourDayCount } from "@/lib/domain/tour";

export interface TourOption {
  id: string;
  name: string;
  code?: string;
  durationDays: number;
  active: boolean;
  channels?: Channel[];
}

/**
 * Ô "Ref package": chọn tour / chương trình mẫu (soạn báo giá sẽ chép lịch trình từ tour này),
 * kèm ô chữ tự do như cũ (dữ liệu cũ kiểu "5D4N"). Chọn tour khi ô chữ trống → điền mã số ngày.
 * Tour cùng số ngày với request lên đầu.
 */
export function TourPackageField({
  tours, defaultTourId, defaultRef, days, error, idPrefix = "", channel = "B2C",
}: {
  tours: TourOption[];
  defaultTourId?: string;
  defaultRef?: string;
  /** Số ngày của request (để gợi ý tour cùng số ngày) */
  days?: number;
  error?: string;
  /** Tiền tố id (khi 1 trang có nhiều form) */
  idPrefix?: string;
  /** Kênh bán của request: tour đúng kênh đứng trước */
  channel?: Channel;
}) {
  const [tourId, setTourId] = useState(defaultTourId ?? "");
  const [ref, setRef] = useState(defaultRef ?? "");
  // Chỉ tour nhiều ngày (tour ½ / 1 ngày dùng để chèn ngày, không làm chương trình chính); giữ tour đang chọn
  const usable = forChannel(tours.filter((t) => (t.active && t.durationDays > 1) || t.id === defaultTourId), channel);
  const match = days ? usable.filter((t) => tourDayCount(t.durationDays) === days) : [];
  const rest = usable.filter((t) => !match.includes(t));
  const label = (t: TourOption) => `${t.code ? `${t.code} · ` : ""}${t.name} (${durationLabel(t.durationDays)})${t.channels && !t.channels.includes(channel) ? ` · ${t.channels.join(" / ")}` : ""}${t.active ? "" : " — ngưng dùng"}`;
  return (
    <div className="grid gap-1.5 sm:col-span-2">
      <div className="flex items-center"><label htmlFor={`${idPrefix}tourProductId`} className="text-sm font-medium">Ref package</label><InfoTip>Chọn tour thì báo giá đầu tiên chép sẵn lịch trình, nội dung và dịch vụ của tour. Ô bên phải là chữ tự do như cũ (vd. 5D4N).</InfoTip></div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_9rem]">
        <select
          id={`${idPrefix}tourProductId`}
          name="tourProductId"
          value={tourId}
          onChange={(e) => {
            const id = e.target.value;
            setTourId(id);
            const t = tours.find((x) => x.id === id);
            if (t && !ref.trim()) setRef(durationCode(t.durationDays));
          }}
          className="h-9 w-full min-w-0 rounded-md border bg-transparent px-2 text-sm"
        >
          <option value="">— Chưa chọn tour —</option>
          {match.length > 0 && (
            <optgroup label={`Cùng số ngày (${days} ngày)`}>
              {match.map((t) => <option key={t.id} value={t.id}>{label(t)}</option>)}
            </optgroup>
          )}
          {rest.length > 0 && (
            <optgroup label={match.length ? "Tour khác" : "Tour / chương trình mẫu"}>
              {rest.map((t) => <option key={t.id} value={t.id}>{label(t)}</option>)}
            </optgroup>
          )}
        </select>
        <Input id={`${idPrefix}refPackage`} name="refPackage" aria-label="Ref package" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="5D4N" />
      </div>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
}
