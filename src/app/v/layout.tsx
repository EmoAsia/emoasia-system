export const metadata = { title: "EmoAsia Travel – Final confirmation", robots: { index: false, follow: false } };
export default function VoucherLayout({ children }: { children: React.ReactNode }) {
  return <div className={`program min-h-svh bg-background text-foreground print:bg-white`}>{children}</div>;
}
