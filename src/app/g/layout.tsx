export const metadata = { title: "EmoAsia Travel – Phiếu guide", description: "Phiếu guide / tài xế EmoAsia Travel", robots: { index: false, follow: false } };
export default function GuideLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-svh bg-muted/40 print:min-h-0 print:bg-white">{children}</div>;
}
