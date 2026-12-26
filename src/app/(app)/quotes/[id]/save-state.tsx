import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface SaveStatus {
  dirty: boolean;
  saving: boolean;
  savedAt: string | null;
  /** Lỗi lần lưu gần nhất (sửa tiếp thì tự lưu lại) */
  error?: string;
  /** Không lưu tiếp được (người khác vừa lưu, hết phiên đăng nhập) → tải lại, phần đang soạn được cất để khôi phục */
  onReload?: () => void;
  /** Số đoạn nội dung còn thiếu tiêu đề / nội dung nên chưa lưu */
  incomplete: number;
  onSave: () => void;
}

/** Trạng thái tự lưu — hiện ở thanh trên và cả hai chế độ Phóng to */
export function SaveState({ dirty, saving, savedAt, error, onReload, incomplete, onSave }: SaveStatus) {
  if (error)
    return (
      <span role="alert" className="inline-flex min-w-0 flex-wrap items-center gap-2 text-xs font-medium text-destructive">
        <span className="min-w-0">Chưa lưu: {error}</span>
        {onReload
          ? <Button size="sm" variant="outline" className="h-7" onClick={onReload}>Tải lại</Button>
          : <Button size="sm" variant="outline" className="h-7" disabled={saving} onClick={onSave}>Lưu</Button>}
      </span>
    );
  return (
    <span className={cn("text-xs", dirty || incomplete ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")} title="Tự lưu sau vài giây ngừng sửa · Ctrl+S để lưu ngay">
      {saving ? "Đang lưu…" : dirty ? "● Có thay đổi" : [savedAt ? `Đã lưu ${savedAt}` : "Đã lưu", incomplete > 0 && `${incomplete} đoạn thiếu nội dung chưa lưu`].filter(Boolean).join(" · ")}
    </span>
  );
}

/** Lần trước chưa lưu được: khôi phục phần đã cất ở máy này, hoặc bỏ */
export function StashBar({ at, onRestore, onDrop }: { at: string; onRestore: () => void; onDrop: () => void }) {
  const when = new Date(at).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-500/10 dark:text-amber-100">
      <span className="min-w-0 flex-1">Có thay đổi chưa lưu được lúc {when}. Khôi phục sẽ ghi đè bản đang hiện.</span>
      <Button size="sm" variant="outline" className="h-7" onClick={onRestore}>Khôi phục</Button>
      <Button size="sm" variant="ghost" className="h-7" onClick={onDrop}>Bỏ</Button>
    </div>
  );
}
