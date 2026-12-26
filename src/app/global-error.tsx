"use client";

import "./globals.css";

/** Lỗi ở layout gốc: thay cả tài liệu nên tự dựng html / body, không dùng component của app */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="vi">
      <body className="font-sans antialiased">
        <main className="mx-auto max-w-md space-y-4 px-4 py-20 text-center">
          <h1 className="text-lg font-semibold">Không tải được trang</h1>
          <p className="text-sm text-muted-foreground">Mất kết nối, app vừa cập nhật hoặc hệ thống gặp lỗi. Something went wrong, please reload the page.</p>
          <button type="button" className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground" onClick={() => window.location.reload()}>Tải lại trang</button>
          {error.digest && <p className="text-xs text-muted-foreground">Mã lỗi {error.digest}</p>}
        </main>
      </body>
    </html>
  );
}
