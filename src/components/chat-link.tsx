"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { InfoTip } from "@/components/info-tip";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Download, Link2, MessageSquare, MoreHorizontal, Search, Unlink } from "lucide-react";
import { toast } from "sonner";
import { importChatToRequest, linkChat, moveChat, searchChatsForRequest, unlinkChat } from "@/app/actions/chat-link";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRun } from "@/components/use-run";
import type { LinkableChat } from "@/lib/integrations/link";
import { cn } from "@/lib/utils";

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Gọi hàm tìm sau khi ngừng gõ 300ms */
export function useChatSearch<T>(fn: (q: string) => Promise<T[]>, enabled: boolean) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<T[] | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const n = ++seq.current;
    const t = setTimeout(() => fn(q).then((r) => n === seq.current && setItems(r)), q ? 300 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, enabled]);
  return { q, setQ, items };
}

/** Hội thoại của người khác: chỉ báo ai đang giữ */
export const assignedTo = (c: LinkableChat) => (c.assignees?.length ? `Pancake đang gán ${c.assignees.join(", ")}` : "Pancake chưa gán ai");

/** 1 dòng hội thoại trong danh sách chọn */
export function ChatRow({ c, action, muted }: { c: LinkableChat; action: React.ReactNode; /** Làm mờ (không chọn được) */ muted?: boolean }) {
  return (
    <li className={cn("flex items-start gap-3 px-3 py-2.5", c.matched && !muted && "bg-primary/5", muted && "bg-muted/40")}>
      <MessageSquare className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className={cn("min-w-0 flex-1 space-y-0.5", muted && "opacity-70")}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">{c.customerName ?? "Khách chưa rõ tên"}</span>
          {c.matched && <ToneBadge t="green">Trùng SĐT / email</ToneBadge>}
          {c.status === "NEW" && <ToneBadge t="blue">Mới</ToneBadge>}
          {c.status === "IGNORED" && <ToneBadge t="gray">Đã bỏ qua</ToneBadge>}
          {(c.status === "LEAD" || c.status === "LINKED") && <ToneBadge t="amber">Đang gắn {c.requestCode || c.requestName}</ToneBadge>}
        </div>
        {c.locked && <div className="text-xs text-amber-800 dark:text-amber-200">{assignedTo(c)}</div>}
        {c.requestId && (c.requestStatus || c.requestSales) && (
          <div className="text-xs text-amber-800 dark:text-amber-200">
            Request {c.requestCode || c.requestName}{c.requestStatus && ` · ${c.requestStatus}`}{c.requestSales && ` · sales ${c.requestSales}`}
          </div>
        )}
        <div className="text-xs text-muted-foreground">
          {c.channelName} · {c.type === "COMMENT" ? "comment" : "inbox"}
          {[c.phone, c.email].filter(Boolean).map((x) => ` · ${x}`)}
          {c.lastCustomerMessageAt && ` · ${timeFmt.format(new Date(c.lastCustomerMessageAt))}`}
        </div>
        {c.snippet && <p className="line-clamp-1 text-xs">{c.snippet}</p>}
      </div>
      <div className="shrink-0">{action}</div>
    </li>
  );
}

/** Nút "Gắn chat Pancake" của 1 chuyến đi: tìm hội thoại có sẵn hoặc dán link Pancake */
export function ChatLinkDialog({ requestId, variant = "outline" }: { requestId: string; variant?: "outline" | "default" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useRun();
  const [ref, setRef] = useState("");
  const [err, setErr] = useState<string>();
  const { q, setQ, items } = useChatSearch(async (s) => {
    const r = await searchChatsForRequest(requestId, s);
    if (r.error) setErr(r.error);
    return r.items ?? [];
  }, open);
  const done = (msg: string) => {
    toast.success(msg);
    setOpen(false);
    setRef("");
    router.refresh();
  };
  const link = (c: LinkableChat) =>
    start(async () => {
      if (c.requestId && !(await confirmDialog(`Hội thoại đang gắn với ${c.requestCode || c.requestName}. Chuyển sang chuyến đi này?`, "Chuyển"))) return;
      const r = await linkChat(c.id, requestId);
      if (r.error) toast.error(r.error);
      else done(`Đã gắn chat của ${c.customerName ?? "khách"}`);
    });
  const importRef = () =>
    start(async () => {
      const r = await importChatToRequest(requestId, ref);
      if (r.error) toast.error(r.error);
      else done(r.added != null ? `Đã tải ${r.added} tin từ Pancake và gắn vào chuyến đi` : "Đã gắn hội thoại");
    });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant={variant}><Link2 /> Gắn chat Pancake</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Gắn chat Pancake vào chuyến đi</DialogTitle>
          <DialogDescription>Hội thoại trùng SĐT / email của khách ở trên cùng. Tìm theo tên, SĐT, email, code request hoặc nội dung tin.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input aria-label="Tìm hội thoại" className="pl-8" placeholder="Tìm tên, SĐT, email, nội dung…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {err ? (
          <p className="text-sm text-rose-700">{err}</p>
        ) : items === null ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Đang tải…</p>
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Không có hội thoại nào{q && " khớp"}. Chat cũ chưa có trong app → dán link bên dưới.</p>
        ) : (
          <ul className="max-h-[45svh] divide-y overflow-y-auto rounded-lg border text-sm">
            {items.map((c) => (
              <ChatRow key={c.id} c={c} muted={c.locked} action={!c.locked && <Button type="button" size="sm" variant={c.matched ? "default" : "outline"} disabled={pending} onClick={() => link(c)}>{c.requestId ? "Chuyển về đây" : "Gắn"}</Button>} />
            ))}
          </ul>
        )}
        <div className="space-y-1.5 rounded-lg border bg-muted/30 p-3">
          <div className="flex items-center"><Label htmlFor="chat-ref">Link hoặc mã hội thoại Pancake</Label><InfoTip>Dùng cho chat cũ trước khi nối webhook: app tải tin từ Pancake (trang phải đã nối ở Quản trị › Tích hợp).</InfoTip></div>
          <div className="flex gap-2">
            <Input id="chat-ref" placeholder="https://pancake.vn/<page>?c_id=…" value={ref} onChange={(e) => setRef(e.target.value)} />
            <Button type="button" variant="outline" disabled={pending || !ref.trim()} onClick={importRef}><Download /> Tải &amp; gắn</Button>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Đóng</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Menu của 1 hội thoại trong mục Chat: chuyển sang request khác / gỡ khỏi chuyến đi */
export function ChatThreadMenu({ conversationId, name }: { conversationId: string; name?: string }) {
  const router = useRouter();
  const [pending, start] = useRun();
  const [moveOpen, setMoveOpen] = useState(false);
  const [ref, setRef] = useState("");
  const unlink = () =>
    start(async () => {
      if (!(await confirmDialog(`Gỡ chat của ${name ?? "khách"} khỏi chuyến đi? Hội thoại quay về Mới ở Pancake Leads.`, "Gỡ chat"))) return;
      const r = await unlinkChat(conversationId);
      if (r.error) toast.error(r.error);
      else {
        toast.success("Đã gỡ chat khỏi chuyến đi");
        router.refresh();
      }
    });
  const move = () =>
    start(async () => {
      const r = await moveChat(conversationId, ref);
      if (r.error) toast.error(r.error);
      else {
        toast.success("Đã chuyển chat sang request khác");
        setMoveOpen(false);
        router.refresh();
      }
    });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Thao tác với hội thoại" disabled={pending}><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setMoveOpen(true)}><ArrowRightLeft /> Chuyển request</DropdownMenuItem>
          <DropdownMenuItem onSelect={unlink} className="text-rose-700"><Unlink /> Gỡ khỏi chuyến đi</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={moveOpen} onOpenChange={setMoveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Chuyển chat sang request khác</DialogTitle>
            <DialogDescription>Nhập số booking, code tour hoặc dán link request / booking.</DialogDescription>
          </DialogHeader>
          <Label htmlFor="move-ref" className="sr-only">Request đích</Label>
          <Input id="move-ref" placeholder="vd. 081226-S5-ALICE-6D-7P" value={ref} onChange={(e) => setRef(e.target.value)} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setMoveOpen(false)}>Huỷ</Button>
            <Button type="button" disabled={pending || !ref.trim()} onClick={move}>Chuyển</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
