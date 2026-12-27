import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  // Logo đọc từ đĩa khi xuất Word
  outputFileTracingIncludes: { "/api/quotes/[[]id[]]/docx": ["./public/logo-emoasia.png"] },
  // Không cho trang khác nhúng app vào khung (bấm nhầm nút Cho phép / Duyệt), không đoán kiểu file
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    },
  ],
  // Trang đã gộp vào view của Requests / Bookings (12/2026) — giữ link cũ
  redirects: async () => [
    { source: "/pipeline", destination: "/requests?view=board", permanent: false },
    { source: "/operations/calendar", destination: "/bookings?view=calendar", permanent: false },
    { source: "/operations", destination: "/bookings", permanent: false },
    // Tài chính của booking: Thu gộp với Invoice (12/2026)
    { source: "/bookings/:id/receipts", destination: "/bookings/:id/payments", permanent: false },
  ],
  experimental: { serverActions: { bodySizeLimit: "10mb" } },
};

export default nextConfig;
