"use client";

import { useEffect } from "react";
import { loadCatalog } from "@/lib/catalog-pack-client";

/** Tải danh mục ngay khi mở app để vào báo giá không phải chờ. Lỗi thì thôi: màn báo giá tự tải lại */
export function CatalogPreload({ packKey }: { packKey: string }) {
  useEffect(() => { loadCatalog(packKey).catch(() => {}); }, [packKey]);
  return null;
}
