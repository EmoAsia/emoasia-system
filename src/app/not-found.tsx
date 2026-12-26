import { connection } from "next/server";
import { db } from "@/lib/data/repo";

export const metadata = { title: "Link không còn dùng được", robots: { index: false } };

/** Link công khai sai / đã thay (chương trình, invoice, voucher, phiếu guide, yêu cầu NCC) — người đọc là khách hoặc đối tác, không có tài khoản */
export default async function NotFound() {
  await connection(); // đọc liên hệ công ty lúc mở trang, không dựng sẵn lúc build
  const s = await db().then((d) => d.settings, () => undefined);
  const contact = [s?.companyEmail, s?.companyWhatsapp && `WhatsApp ${s.companyWhatsapp}`].filter(Boolean).join(" · ");
  return (
    <main className="mx-auto max-w-md space-y-4 px-4 py-20 text-center">
      <p className="text-sm font-semibold tracking-wide text-primary">EmoAsia Travel</p>
      <h1 className="text-lg font-semibold">This link is no longer available</h1>
      <p className="text-sm text-muted-foreground">Please ask your EmoAsia travel consultant for the latest link.</p>
      <p lang="vi" className="text-sm text-muted-foreground">Link không còn dùng được. Anh/chị liên hệ người phụ trách bên EmoAsia để lấy link mới.</p>
      {contact && <p className="text-sm">{contact}</p>}
    </main>
  );
}
