/** Tên nhân viên khách thấy: tên gửi khách, trống thì họ tên (bỏ phần ghi chú trong ngoặc) */
export function clientName(u: { name: string; nickname?: string | null }): string {
  return u.nickname?.trim() || u.name.replace(/\s*\(.*?\)\s*/g, " ").trim();
}

/** Lời chào "Hi …": tên gửi khách dùng nguyên; họ tên tiếng Việt thì lấy chữ cuối */
export function greetingName(u: { name: string; nickname?: string | null }): string {
  return u.nickname?.trim() || clientName(u).split(/\s+/).at(-1)!;
}
