/** Cảnh báo của báo giá; có `action` / `href` = sửa được ngay từ chỗ hiện cảnh báo (bảng tính giá, hộp Gửi báo giá) */
export type QuoteWarn = string | { text: string; action?: { label: string; onClick: () => void }; href?: string };

export const warnText = (w: QuoteWarn) => (typeof w === "string" ? w : w.text);

export function WarnBody({ w }: { w: QuoteWarn }) {
  if (typeof w === "string") return <span className="min-w-0">{w}</span>;
  return (
    <span className="min-w-0">
      {w.text}
      {w.action && <> · <button type="button" onClick={w.action.onClick} className="font-medium underline underline-offset-2">{w.action.label}</button></>}
      {w.href && <> · <a href={w.href} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">Mở dịch vụ</a></>}
    </span>
  );
}
