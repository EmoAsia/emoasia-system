"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRun } from "@/components/use-run";
import { chooseQuote } from "@/app/actions/quotes";

/** Request: đánh dấu RV khách đã chốt (chuyển dấu chốt từ RV khác nếu có) / bỏ chốt */
export function ChooseQuoteButton({ id, revision, chosenRevision, on }: { id: string; revision: number; chosenRevision?: number; on: boolean }) {
  const [pending, start] = useRun();
  const router = useRouter();
  const run = () => start(async () => {
    if (on && chosenRevision && !(await confirmDialog(`RV${chosenRevision} đang là bản khách chốt — chuyển sang RV${revision}?`, "Chuyển"))) return;
    const r = await chooseQuote(id, on);
    if (r.error) toast.error(r.error);
    else { toast.success(on ? `RV${revision} · khách chốt` : `Đã bỏ chốt RV${revision}`); router.refresh(); }
  });
  return on ? (
    <Button size="sm" variant="outline" disabled={pending} onClick={run}><CheckCircle2 /> Khách chốt</Button>
  ) : (
    <Button size="sm" variant="ghost" disabled={pending} onClick={run}><Undo2 /> Bỏ chốt</Button>
  );
}
