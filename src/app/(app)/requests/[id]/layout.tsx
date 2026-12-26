import { requestTitle } from "@/lib/trip-title";

export const generateMetadata = async ({ params }: { params: Promise<{ id: string }> }) => requestTitle((await params).id);

export default function RequestLayout({ children }: { children: React.ReactNode }) {
  return children;
}
