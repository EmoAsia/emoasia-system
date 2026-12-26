import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NavNudge } from "@/components/nav-nudge";
import { RegisterSW } from "@/components/pwa";
import { cn } from "@/lib/utils";

const sans = Be_Vietnam_Pro({ subsets: ["latin", "vietnamese"], weight: ["400", "500", "600", "700"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: { default: "EmoAsia System", template: "%s · EmoAsia" },
  description: "Quản lý request, booking và điều tour EmoAsia Travel",
  icons: { icon: "/icon.svg", apple: "/apple-icon.png" },
  appleWebApp: { capable: true, title: "EmoAsia", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#1f2a52" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={cn("font-sans antialiased", sans.variable)}>
      <body>
        <TooltipProvider>{children}</TooltipProvider>
        {/* Góc dưới, cao hơn thanh dính đáy (72px) và né thanh icon phải (64px): không che nút ở đầu trang */}
        <Toaster richColors closeButton position="bottom-right" offset={{ bottom: 72, right: 64 }} mobileOffset={{ bottom: 72 }} />
        <NavNudge />
        <RegisterSW />
      </body>
    </html>
  );
}
