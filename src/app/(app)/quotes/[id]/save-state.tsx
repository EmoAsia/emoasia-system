import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface SaveStatus {
  dirty: boolean;
  saving: boolean;
  savedAt: string | null;
  /** Lỗi lần lưu gần nhất (sửa tiếp thì tự lưu lại) */
  error?: string;
  /** Người khác vừa lưu: phải tải lại trang */
  stale?: boolean;
  /** Số đoạn nội dung còn thiếu tiêu đề / nội dung nên chưa lưu */
  incomplete: number;
  onSave: () => void;
}

/** Trạng thái tự lưu — hiện ở thanh trên và cả hai chế độ Phóng to */
export function SaveState({ dirty, saving, savedAt, error, stale, incomplete, onSave }: SaveStatus) {
  if (error && !saving)
    return (
      <span role="alert" className="inline-flex min-w-0 flex-wrap items-center gap-2 text-xs font-medium text-destructive">
        <span className="min-w-0">Chưa lưu: {error}</span>
        {stale ? <Button size="sm" variant="outline" className="h-7" onClick={() => window.location.reload()}>Tải lại</Button> : <Button size="sm" variant="outline" className="h-7" onClick={onSave}>Lưu</Button>}
      </span>
    );
  return (
    <span className={cn("text-xs", dirty || incomplete ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")} title="Tự lưu sau vài giây ngừng sửa · Ctrl+S để lưu ngay">
      {saving ? "Đang lưu…" : dirty ? "● Có thay đổi" : [savedAt ? `Đã lưu ${savedAt}` : "Đã lưu", incomplete > 0 && `${incomplete} đoạn thiếu nội dung chưa lưu`].filter(Boolean).join(" · ")}
    </span>
  );
}
