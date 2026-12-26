import { describe, expect, it } from "vitest";
import { z } from "zod";
import { keepNewer, OPENED } from "@/lib/form-merge";

const Schema = z.object({ name: z.string().trim().min(2), note: z.string().trim().optional().transform((v) => v || undefined), qty: z.coerce.number(), active: z.enum(["on"]).optional() });
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const run = (opened: Record<string, string>, typed: Record<string, string>, now: Record<string, unknown>) => {
  const form = fd({ ...typed, [OPENED]: JSON.stringify(opened) });
  const v = Schema.parse(Object.fromEntries(form));
  return { clash: keepNewer(form, Schema, v, now), v };
};

describe("lưu form mở từ trước", () => {
  const opened = { name: "An", note: "", qty: "2", active: "on" };
  it("ô mình không sửa giữ theo người vừa sửa, ô mình sửa thì lưu", () => {
    const { clash, v } = run(opened, { ...opened, note: "ăn chay" }, { name: "An", note: undefined, qty: 6, active: false });
    expect(clash).toBeUndefined();
    expect(v).toEqual({ name: "An", note: "ăn chay", qty: 6, active: false });
  });
  it("cùng sửa một ô: báo lỗi ở ô đó, không đè; sửa ra cùng giá trị thì thôi", () => {
    expect(run(opened, { ...opened, qty: "3" }, { qty: 6 }).clash?.fieldErrors).toEqual({ qty: "Người khác vừa đổi thành “6”. Đóng và mở lại form" });
    expect(run(opened, { ...opened, qty: "6" }, { qty: 6 }).clash).toBeUndefined();
  });
  it("người khác xoá trắng ô mình không sửa: giữ trống", () => {
    expect(run({ ...opened, note: "cũ" }, { ...opened, note: "cũ", name: "Anh" }, { name: "An", note: null }).v).toMatchObject({ name: "Anh", note: null });
  });
  it("không có giá trị lúc mở (AI): lưu như gửi lên", () => {
    const form = fd({ name: "An", qty: "1" }), v = Schema.parse(Object.fromEntries(form));
    expect(keepNewer(form, Schema, v, { qty: 9 })).toBeUndefined();
    expect(v.qty).toBe(1);
  });
  it("giá trị cũ sai định dạng không chặn việc lưu", () => {
    expect(run({ ...opened, name: "A" }, { ...opened, name: "Anh" }, { name: "A", qty: 7 })).toMatchObject({ clash: undefined, v: { name: "Anh", qty: 7 } });
  });
});
