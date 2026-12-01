import { Playfair_Display } from "next/font/google";

const serif = Playfair_Display({ subsets: ["latin", "vietnamese"], variable: "--font-program-serif" });

export const metadata = { title: "EmoAsia Travel – Final confirmation", robots: { index: false, follow: false } };
export default function VoucherLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${serif.variable} program min-h-svh bg-[#f7f5f0] text-[#1d2a2b] print:bg-white`}>{children}</div>;
}
