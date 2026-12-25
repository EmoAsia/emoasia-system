import { bookingQuoteRoute } from "../../../../_trip/quote-route";

export const metadata = { title: "Itinerary & Pricing" };
export const dynamic = "force-dynamic";

export default async function BookingQuotePage({ params }: { params: Promise<{ id: string; rv: string }> }) {
  const { id, rv } = await params;
  return bookingQuoteRoute(id, rv);
}
