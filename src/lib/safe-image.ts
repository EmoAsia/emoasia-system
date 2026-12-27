import "server-only";
import { lookup } from "node:dns";
import { get } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import sharp from "sharp";

/** Địa chỉ nội bộ: link ảnh do người dùng dán, server không được gọi vào mạng riêng */
const inner = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) inner.addSubnet(net, bits, "ipv4");
// Chỉ cho IPv6 công khai (2000::/3), trừ 6to4 / Teredo / NAT64 có thể bọc địa chỉ IPv4 nội bộ
const v6 = new BlockList();
v6.addSubnet("2000::", 3, "ipv6");
const v6wrap = new BlockList();
v6wrap.addSubnet("2002::", 16, "ipv6");
v6wrap.addSubnet("2001::", 32, "ipv6");

export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return !inner.check(ip, "ipv4");
  return kind === 6 && v6.check(ip, "ipv6") && !v6wrap.check(ip, "ipv6");
}

/** Kiểm ngay địa chỉ sẽ kết nối (không tra DNS hai lần) */
const publicLookup: LookupFunction = (host, opts, cb) =>
  lookup(host, { ...opts, all: true }, (err, list) => {
    if (err) return cb(err, "", 4);
    if (!list.length || list.some((x) => !isPublicAddress(x.address))) return cb(new Error("Địa chỉ không được phép"), "", 4);
    if (opts.all) (cb as unknown as (e: null, l: typeof list) => void)(null, list);
    else cb(null, list[0].address, list[0].family);
  });

const MAX_BYTES = 15 * 1024 * 1024;

function download(link: string, signal: AbortSignal, hops = 3): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const url = new URL(link);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:" || (isIP(host) && !isPublicAddress(host))) return fail(new Error("Link ảnh không được phép"));
    const req = get(url, { lookup: publicLookup, signal, headers: { Accept: "image/*", "User-Agent": "Mozilla/5.0" } }, (res) => {
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (!hops) return fail(new Error("Chuyển hướng quá nhiều lần"));
        return void Promise.resolve().then(() => download(new URL(res.headers.location!, url).href, signal, hops - 1)).then(ok, fail);
      }
      if (code !== 200) { res.resume(); return fail(new Error(`HTTP ${code}`)); }
      const parts: Buffer[] = [];
      let size = 0;
      res.on("data", (x: Buffer) => { size += x.length; if (size > MAX_BYTES) req.destroy(new Error("Ảnh quá lớn")); else parts.push(x); });
      res.on("end", () => ok(Buffer.concat(parts)));
      res.on("error", fail);
    });
    req.on("error", fail);
  });
}

/** Tải nguyên file ảnh theo link người dùng dán (chỉ https, không vào mạng nội bộ, tối đa 15 MB) */
export const downloadImage = (link: string) => download(link, AbortSignal.timeout(12_000));

/** Tải ảnh theo link, cắt đúng khung và đổi sang JPG (Word không mở được WebP / AVIF). Lỗi thì trả undefined */
export async function fetchJpeg(link: string, width: number, height: number): Promise<Buffer | undefined> {
  try {
    const raw = await downloadImage(link);
    return await sharp(raw, { limitInputPixels: 60_000_000 }).rotate().resize(width, height, { fit: "cover" }).flatten({ background: "#ffffff" }).jpeg({ quality: 80 }).toBuffer();
  } catch {
    return undefined;
  }
}
