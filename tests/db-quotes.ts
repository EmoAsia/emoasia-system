import { db, dbWithCatalog, withQuotes } from "@/lib/data/repo";

/** `db()` kèm nội dung của mọi báo giá — chỉ cho test (app chỉ nạp bản đang xem: `quoteParts`) */
export const dbq = async () => { const d = await db(); return withQuotes(d, d.quotes.map((x) => x.id)); };
export const dbqCatalog = async () => { const d = await dbWithCatalog(); return withQuotes(d, d.quotes.map((x) => x.id)); };
