"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { undoRequestWork } from "@/app/actions/request-work";
import { setRequestStatus } from "@/app/actions/requests";
import { Board, type BoardCard } from "@/components/board";
import { LostReasonFields, useLostReason } from "@/components/lost-reason";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useRun } from "@/components/use-run";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import type { RequestBoardColumn } from "@/lib/domain/request-list";
import type { RequestStatus } from "@/lib/domain/types";

export interface RequestCardData extends BoardCard {
  /** Kéo được: request chưa chốt, người xem sửa được */
  drag?: { status: RequestStatus };
}

const COLUMNS: { id: RequestBoardColumn; label: string; accent: string }[] = [
  { id: "NEW", label: REQUEST_STATUS_LABEL.NEW, accent: "bg-sky-500" },
  { id: "CONTACTED", label: REQUEST_STATUS_LABEL.CONTACTED, accent: "bg-indigo-500" },
  { id: "QUOTED", label: REQUEST_STATUS_LABEL.QUOTED, accent: "bg-amber-500" },
  { id: "FOLLOW_UP", label: REQUEST_STATUS_LABEL.FOLLOW_UP, accent: "bg-violet-500" },
  { id: "WON", label: REQUEST_STATUS_LABEL.WON, accent: "bg-emerald-500" },
];

async function setStatus(id: string, status: RequestStatus, extra: Record<string, string> = {}) {
  const f = new FormData();
  f.set("status", status);
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return setRequestStatus(id, {}, f);
}

/**
 * Requests · view Board: mỗi cột một trạng thái. Kéo thẻ sang cột khác để đổi trạng thái (có Hoàn tác),
 * thả vào Đã chốt mở hộp thoại chốt booking, thả vào ô "Không chốt" hỏi lý do. Request đã chốt không kéo.
 */
export function RequestsBoard({ cols, totals, listQuery }: { /** Bộ lọc đang chọn, thêm vào link "xem tất cả" sang List */ listQuery: string; cols: Record<RequestBoardColumn, RequestCardData[]>; totals: Record<RequestBoardColumn, { n: number; value: number }> }) {
  const router = useRouter();
  const [lost, setLost] = useState<RequestCardData | null>(null);
  /** Thẻ vừa thả: hiện ngay ở chỗ mới; bỏ khi server gửi dữ liệu mới (`cols` đổi) */
  const [moved, setMoved] = useState<Record<string, RequestStatus>>({});
  const [seen, setSeen] = useState(cols);
  const [pending, start] = useRun();
  if (seen !== cols) {
    setSeen(cols);
    setMoved({});
  }

  const change = (c: RequestCardData, to: RequestStatus, extra?: Record<string, string>) => {
    if (!c.drag) return;
    const back = () => setMoved((m) => { const n = { ...m }; delete n[c.id]; return n; });
    setMoved((m) => ({ ...m, [c.id]: to }));
    start(async () => {
      const r = await setStatus(c.id, to, extra);
      if (r.error || r.fieldErrors) {
        back();
        return void toast.error(r.error ?? Object.values(r.fieldErrors ?? {})[0] ?? "Không đổi được trạng thái");
      }
      router.refresh();
      toast.success(`${c.name} → ${REQUEST_STATUS_LABEL[to]}`, {
        action: {
          label: "Hoàn tác",
          onClick: () => void undoRequestWork(r.batch ?? "").then((u) => {
            if (u.error) return void toast.error(u.error);
            back();
            router.refresh();
          }),
        },
      });
    });
  };

  const view = Object.fromEntries(COLUMNS.map((x) => [x.id, [] as RequestCardData[]])) as Record<RequestBoardColumn, RequestCardData[]>;
  const sums = Object.fromEntries(COLUMNS.map((x) => [x.id, { ...totals[x.id] }])) as typeof totals;
  for (const { id } of COLUMNS)
    for (const c of cols[id]) {
      const to = moved[c.id] ?? id;
      if (to !== id) sums[id].n--;
      if (to === "LOST") continue;
      if (to !== id) sums[to].n++;
      view[to].push(c);
    }

  return (
    <>
      <Board
        columns={COLUMNS}
        cols={view}
        totals={sums}
        allHref={(id) => `/requests?${id === "WON" ? "tab=won" : `tab=open&f.status=${id}`}${listQuery}`}
        dnd={{
          canDrag: (c) => !!c.drag && !moved[c.id],
          canDrop: () => true,
          onDrop: (c, to) => (to === "WON" ? router.push(`/requests/${c.id}?chot=1`) : change(c, to)),
          hint: { WON: "Thả vào đây để chốt booking" },
          trash: { label: REQUEST_STATUS_LABEL.LOST, onDrop: setLost },
        }}
      />
      <LostDialog card={lost} pending={pending} onClose={() => setLost(null)} onSubmit={(v) => { if (lost) change(lost, "LOST", v); setLost(null); }} />
    </>
  );
}

function LostDialog({ card, pending, onClose, onSubmit }: { card: RequestCardData | null; pending: boolean; onClose: () => void; onSubmit: (v: { lostCode: string; lostReason: string }) => void }) {
  return (
    <Dialog open={!!card} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Không chốt — {card?.name}</DialogTitle></DialogHeader>
        {card && <LostForm key={card.id} pending={pending} onClose={onClose} onSubmit={onSubmit} />}
      </DialogContent>
    </Dialog>
  );
}

function LostForm({ pending, onClose, onSubmit }: { pending: boolean; onClose: () => void; onSubmit: (v: { lostCode: string; lostReason: string }) => void }) {
  const lost = useLostReason();
  return (
    <>
      <div className="grid gap-4"><LostReasonFields {...lost} id="board-lost" /></div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>Huỷ</Button>
        <Button variant="destructive" disabled={pending || !lost.ready} onClick={() => onSubmit({ lostCode: lost.code, lostReason: lost.note.trim() })}>Không chốt</Button>
      </DialogFooter>
    </>
  );
}
