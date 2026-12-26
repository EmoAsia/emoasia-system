"use client";

import { useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { searchChatsForNewRequest } from "@/app/actions/chat-link";
import { ChatRow, useChatSearch } from "@/components/chat-link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/** Chọn 1 hội thoại Pancake chưa gắn request (form "Request mới") — trùng SĐT / email ở trên cùng */
export function ChatPickerDialog({ phone, email, canAssign, onPick }: { phone: string; email: string; /** Quản lý: thấy mọi hội thoại */ canAssign: boolean; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const { q, setQ, items } = useChatSearch((s) => searchChatsForNewRequest(s, phone, email), open);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">Chọn hội thoại…</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Chọn chat Pancake</DialogTitle>
          <DialogDescription>
            Chọn hội thoại chưa gắn request: form tự điền các ô còn trống, request tạo ra sẽ gắn với hội thoại này. Hội thoại đã gắn request khác hiện mờ — mở request đó để kiểm tra trước khi tạo trùng.
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input aria-label="Tìm hội thoại" className="pl-8" placeholder="Tìm tên, SĐT, email, nội dung…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {items === null ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Đang tải…</p>
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Không có hội thoại nào{q && " khớp"}{canAssign ? "." : " đang gán cho bạn trên Pancake."}</p>
        ) : (
          <ul className="max-h-[55svh] divide-y overflow-y-auto rounded-lg border text-sm">
            {items.map((c) => (
              <ChatRow
                key={c.id}
                c={c}
                muted={!!c.requestId || c.locked}
                action={
                  c.requestId ? (
                    c.requestHref ? (
                      <Button asChild size="sm" variant="ghost">
                        <a href={c.requestHref} target="_blank" rel="noreferrer"><ExternalLink /> Mở request</a>
                      </Button>
                    ) : null
                  ) : c.locked ? null : (
                    <Button type="button" size="sm" variant={c.matched ? "default" : "outline"} onClick={() => { onPick(c.id); setOpen(false); }}>Chọn</Button>
                  )
                }
              />
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
