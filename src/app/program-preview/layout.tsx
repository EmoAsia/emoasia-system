import { Playfair_Display } from "next/font/google";

const serif = Playfair_Display({ subsets: ["latin", "vietnamese"], variable: "--font-program-serif" });

/** Trang chương trình cho khách: không có thanh menu của app, không cho Google index */
export const metadata = { robots: { index: false, follow: false } };

export default function ProgramLayout({ children }: { children: React.ReactNode }) {
  return <div className={serif.variable}>{children}</div>;
}
