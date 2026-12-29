"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type ComponentProps } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { loadCatalog, onCatalog, readyCatalog, type Catalog } from "@/lib/catalog-pack-client";
import { QuoteEditor } from "./quote-editor";

type Props = Omit<ComponentProps<typeof QuoteEditor>, "products" | "prices"> & {
  /** Mã gói danh mục (`catalogPackKey`) */
  packKey: string;
  /** Dịch vụ đã ngưng mà bản này còn dùng (không có trong gói) */
  retired: Catalog;
};

/** Màn soạn chỉ hiện khi đã có đủ danh mục (tải sẵn lúc mở app). Danh mục đổi lúc đang soạn: giữ bản cũ tới khi tải xong bản mới, không mất nội dung đang soạn */
export function QuoteEditorLoader({ packKey, retired, ...props }: Props) {
  const now = useSyncExternalStore(onCatalog, () => readyCatalog(packKey), () => undefined);
  const [last, setLast] = useState(now);
  if (now && now !== last) setLast(now);
  const cat = now ?? last;
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let off = false;
    setFailed(false);
    loadCatalog(packKey).catch(() => { if (!off) setFailed(true); });
    return () => { off = true; };
  }, [packKey, tries]);
  const data = useMemo(() => {
    if (!cat || !retired.products.length) return cat;
    const have = new Set(cat.products.map((p) => p.id)), add = retired.products.filter((p) => !have.has(p.id)), ids = new Set(add.map((p) => p.id));
    return { products: [...cat.products, ...add], prices: [...cat.prices, ...retired.prices.filter((x) => ids.has(x.productId))] };
  }, [cat, retired]);

  if (!data) {
    return (
      <div role="status" className="flex min-h-60 flex-col items-center justify-center gap-3 rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        {failed
          ? <><p>Chưa tải được danh mục</p><Button variant="outline" size="sm" onClick={() => setTries((n) => n + 1)}>Thử lại</Button></>
          : <><Loader2 className="size-5 animate-spin" aria-hidden /><p>Đang tải danh mục…</p></>}
      </div>
    );
  }
  return <QuoteEditor {...props} products={data.products} prices={data.prices} />;
}
