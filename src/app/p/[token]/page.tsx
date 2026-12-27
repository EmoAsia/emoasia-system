import { quotesEnabled } from "@/lib/features";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProgramView } from "@/components/program/program-view";
import { programTitle } from "@/lib/data/program-doc";
import { isOutsideVisitor, recordProgramView, serviceNamesEn } from "@/lib/data/program-views";
import { db, quoteParts } from "@/lib/data/repo";
import { quoteTrip } from "@/lib/domain/quote-owner";
import { todayISO } from "@/lib/domain/dates";
import { parseDayImages } from "@/lib/domain/program";
import { requestOrigin } from "@/lib/auth/origin";

export const dynamic = "force-dynamic";

async function load(token: string) {
  if (!/^[a-zA-Z2-9]{24}$/.test(token)) return undefined;
  const d = await db();
  if (!quotesEnabled(d.settings)) return undefined;
  const q = d.quotes.find((x) => x.shareToken === token);
  return q ? { d, q } : undefined;
}

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const x = await load((await params).token);
  if (!x) return { title: { absolute: "EmoAsia Travel" }, description: "EmoAsia Travel" };
  const { b } = quoteTrip(x.d, x.q);
  const title = programTitle(x.q, b?.bookingNo), description = "Your private travel itinerary by EmoAsia Travel";
  // Ảnh xem trước khi dán link vào WhatsApp / Messenger: ảnh đầu tiên của chương trình, không có thì logo
  const image = (await quoteParts([x.q.id])).quoteDays.flatMap((y) => parseDayImages(y.imageUrl))[0]?.url ?? `${await requestOrigin()}/icon-512.png`;
  return { title: { absolute: title }, description, robots: { index: false, follow: false }, openGraph: { title: x.q.title || "Your Vietnam itinerary", description, siteName: "EmoAsia Travel", type: "website", images: [image] } };
}

/** Link riêng gửi khách: không cần đăng nhập; mã ngẫu nhiên 24 ký tự */
export default async function PublicProgramPage({ params }: { params: Promise<{ token: string }> }) {
  const x = await load((await params).token);
  if (!x) notFound();
  // Người trong công ty đang đăng nhập, bot xem trước link thì không tính là khách mở
  if (await isOutsideVisitor()) await recordProgramView(x.q.id);
  return <ProgramView d={x.d} q={x.q} today={todayISO()} names={await serviceNamesEn(x.q.id)} url={`${await requestOrigin()}/p/${x.q.shareToken}`} />;
}
