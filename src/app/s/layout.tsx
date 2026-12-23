/** Trang xác nhận cho nhà cung cấp: không có menu app, không cho Google index */
export const metadata = { title: "EmoAsia Travel – Xác nhận dịch vụ", description: "Yêu cầu đặt dịch vụ từ EmoAsia Travel", robots: { index: false, follow: false } };

export default function SupplierLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-svh bg-muted/40">{children}</div>;
}
