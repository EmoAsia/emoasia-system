/** Cảnh báo của báo giá; có `action` = sửa được ngay tại chỗ hiện cảnh báo (bảng tính giá, hộp Gửi báo giá) */
export type QuoteWarn = string | { text: string; action: { label: string; onClick: () => void } };

export const warnText = (w: QuoteWarn) => (typeof w === "string" ? w : w.text);

export function WarnBody({ w }: { w: QuoteWarn }) {
  if (typeof w === "string") return <span className="min-w-0">{w}</span>;
  return (
    <span className="min-w-0">
      {w.text} · <button type="button" onClick={w.action.onClick} className="font-medium underline underline-offset-2">{w.action.label}</button>
    </span>
  );
}
