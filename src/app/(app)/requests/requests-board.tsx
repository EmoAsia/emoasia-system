"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { setRequestStatus } from "@/app/actions/requests";
import { Board, type BoardCard } from "@/components/board";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import type { RequestBoardColumn } from "@/lib/domain/request-list";
import type { RequestStatus } from "@/lib/domain/types";

export interface RequestCardData extends BoardCard {
  /** Kéo được: request chưa chốt, người xem sửa được — trạng thái hiện tại + hạn follow-up để hoàn tác */
  drag?: { status: RequestStatus; fu?: string };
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
  const [pending, start] = useTransition();
  if (seen !== cols) {
    setSeen(cols);
    setMoved({});
  }

  const change = (c: RequestCardData, to: RequestStatus, extra?: Record<string, string>) => {
    const prev = c.drag;
    if (!prev) return;
    const back = () => setMoved((m) => { const n = { ...m }; delete n[c.id]; return n; });
    setMoved((m) => ({ ...m, [c.id]: to }));
    start(async () => {
      const r = await setStatus(c.id, to, extra);
      if (r.error || r.fieldErrors) {
        back();
        return void toast.error(r.error ?? r.fieldErrors?.lostReason ?? "Không đổi được trạng thái");
      }
      router.refresh();
      toast.success(`${c.name} → ${REQUEST_STATUS_LABEL[to]}`, {
        action: {
          label: "Hoàn tác",
          onClick: () => void setStatus(c.id, prev.status, prev.fu ? { nextFollowUpAt: prev.fu } : {}).then((u) => {
            if (u.error || u.fieldErrors) return void toast.error(u.error ?? "Không hoàn tác được");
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
      <LostDialog card={lost} pending={pending} onClose={() => setLost(null)} onSubmit={(reason) => { if (lost) change(lost, "LOST", { lostReason: reason }); setLost(null); }} />
    </>
  );
}

function LostDialog({ card, pending, onClose, onSubmit }: { card: RequestCardData | null; pending: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  const close = () => { setReason(""); onClose(); };
  return (
    <Dialog open={!!card} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Không chốt — {card?.name}</DialogTitle></DialogHeader>
        <label className="space-y-1.5 text-sm">
          <span className="font-medium">Lý do</span>
          <Textarea autoFocus rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Khách chọn công ty khác, đổi kế hoạch…" />
        </label>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>Huỷ</Button>
          <Button variant="destructive" disabled={pending || reason.trim().length < 2} onClick={() => { onSubmit(reason.trim()); setReason(""); }}>Không chốt</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
