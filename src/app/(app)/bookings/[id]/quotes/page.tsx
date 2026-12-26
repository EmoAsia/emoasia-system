import { bookingSectionRoute } from "../../../_trip/routes";

export const metadata = { title: "Itinerary & Pricing" };
export const dynamic = "force-dynamic";

export default async function BookingSectionPage({ params }: { params: Promise<{ id: string }> }) {
  return bookingSectionRoute((await params).id, "quotes");
}
