/** Trình duyệt: thu nhỏ ảnh trước khi gửi (Vercel nhận tối đa 4,5 MB). Không mở được thì gửi nguyên, server báo lỗi */
export async function shrinkImage(file: Blob, maxSide = 2000): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    const g = c.getContext("2d")!;
    // Ảnh PNG nền trong suốt: JPG không có trong suốt, không tô thì thành nền đen
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return (await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.9))) ?? file;
  } catch {
    return file;
  }
}
