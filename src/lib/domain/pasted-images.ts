/**
 * Hình trong nội dung dán (text/html của clipboard). `links` = https hoặc data: lấy được;
 * `lost` = hình chỉ có đường dẫn trên máy người copy (Word: file:///…), trình duyệt không cho đọc → phải dán riêng từng hình.
 */
export function pastedImages(html: string): { links: string[]; lost: number } {
  const links: string[] = [];
  let lost = 0;
  // Word bọc cùng một hình 2 lần: <v:imagedata> trong chú thích có điều kiện và <img> — chỉ đọc <img> ngoài chú thích
  for (const [tag] of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<img\b[^>]*>/gi)) {
    const src = (tag.match(/\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.slice(1).find(Boolean) ?? "").replace(/&amp;/g, "&").trim();
    // Ảnh đếm lượt xem, biểu tượng nhỏ
    const size = ["width", "height"].map((k) => Number(tag.match(new RegExp(`\\s${k}\\s*=\\s*["']?(\\d+)`, "i"))?.[1] ?? 999));
    if (Math.min(...size) < 100) continue;
    if (/^https:\/\//i.test(src) || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(src)) { if (!links.includes(src)) links.push(src); }
    else if (src) lost++;
  }
  return { links, lost };
}
