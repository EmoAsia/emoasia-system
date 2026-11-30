import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RegisterSW } from "@/components/pwa";
import { cn } from "@/lib/utils";

const inter = Inter({ subsets: ["latin", "vietnamese"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: { default: "EmoAsia System", template: "%s · EmoAsia" },
  description: "Quản lý request, booking và điều tour EmoAsia Travel",
  icons: { icon: "/icon.svg", apple: "/apple-icon.png" },
  appleWebApp: { capable: true, title: "EmoAsia", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#11656d" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={cn("font-sans antialiased", inter.variable)}>
      <body>
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster richColors position="top-right" />
        <RegisterSW />
      </body>
    </html>
  );
}
