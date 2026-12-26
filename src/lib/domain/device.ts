/** Tên thiết bị dễ nhận từ user agent: "Chrome · Windows", "Safari · iPhone" */
export function deviceName(ua: string | undefined | null): string {
  if (!ua) return "Thiết bị không rõ";
  const has = (re: RegExp) => re.test(ua);
  const browser = has(/Edg(e|A|iOS)?\//) ? "Edge" : has(/OPR\/|Opera/) ? "Opera" : has(/coc_coc/i) ? "Cốc Cốc" : has(/SamsungBrowser/) ? "Samsung Internet" : has(/Firefox|FxiOS/) ? "Firefox" : has(/Chrome|CriOS/) ? "Chrome" : has(/Safari/) ? "Safari" : "Trình duyệt khác";
  const os = has(/iPhone/) ? "iPhone" : has(/iPad/) ? "iPad" : has(/Android/) ? "Android" : has(/Windows/) ? "Windows" : has(/Mac OS X|Macintosh/) ? "Mac" : has(/CrOS/) ? "Chromebook" : has(/Linux/) ? "Linux" : undefined;
  return os ? `${browser} · ${os}` : browser;
}
