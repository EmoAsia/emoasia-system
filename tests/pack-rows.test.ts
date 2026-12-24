import { describe, expect, it } from "vitest";
import { packRows, unpackRows } from "@/lib/pack-rows";

describe("pack-rows", () => {
  it("dựng lại đúng các dòng", () => {
    const rows = [
      { id: "a", n: 1, s: "", b: false, x: null as string | null, o: undefined as number | undefined },
      { id: "b", n: 0, s: "x", b: true, x: "y", o: 2 },
    ];
    const p = packRows(rows);
    expect(p.keys).toEqual(["id", "n", "s", "b", "x", "o"]);
    // Qua JSON thuần, undefined trong mảng thành null (RSC thì giữ undefined)
    expect(unpackRows(JSON.parse(JSON.stringify(p)))).toEqual([{ id: "a", n: 1, s: "", b: false, x: null, o: null }, rows[1]]);
    expect(unpackRows(p)).toEqual(rows.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined))));
  });
  it("cột giống nhau gửi 1 giá trị, cột chữ lặp lại gửi bảng tra; dựng lại y nguyên", () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ id: `id-${i}`, sales: i % 2 ? "Nguyễn Văn A" : "Trần Thị B", none: undefined as string | undefined, same: "FB Ads", tags: ["x"], n: i % 3 }));
    const p = packRows(rows);
    expect(p.cols.map((c) => Object.keys(c).join())).toEqual(["v", "d,i", "c", "c", "v", "v"]);
    expect(unpackRows(p)).toEqual(rows.map(({ none: _n, ...r }) => r));
    expect(unpackRows(JSON.parse(JSON.stringify(p)))).toEqual(rows.map(({ none: _n, ...r }) => r));
  });
  it("danh sách rỗng", () => expect(unpackRows(packRows([]))).toEqual([]));
});
