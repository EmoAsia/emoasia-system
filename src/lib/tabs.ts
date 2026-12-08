/** Chọn tab hợp lệ từ `?tab=` (trang server đọc searchParams rồi truyền cho `UrlTabs`); sai / trống → tab đầu */
export function pickTab<T extends string>(raw: string | string[] | undefined, tabs: readonly T[]): T {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return tabs.includes(v as T) ? (v as T) : tabs[0];
}
