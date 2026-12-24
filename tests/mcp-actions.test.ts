import { describe, expect, it } from "vitest";
import { ACTION_NAMES, ACTION_SPECS, buildForm, checkArgs, describeAction, type ActionSpec } from "@/lib/mcp/action-specs";
import { createSeed } from "@/lib/data/seed";

/** Cầu nối AI → server action: danh mục, kiểm tham số, ghép form (giữ trường không sửa) */
const spec = (n: keyof typeof ACTION_SPECS): ActionSpec => ACTION_SPECS[n];

describe("danh mục action", () => {
  it("không có nhóm Quản trị loại trừ: quản trị hệ thống, tiền, xoá / huỷ, nhân sự", () => {
    const banned = /pay|payment|invoice|settlement|fin_|ledger|payroll|leave|employee|delete|remove|unlink|revoke|void|cancel|impersonat|password|user|token|feature|setting|integration|^import_(?!chat)|catalog_import|reset|bank|chat_reply|send_chat/;
    expect(ACTION_NAMES.filter((n) => banned.test(n))).toEqual([]);
  });
  it("mô tả đủ cho AI", () => {
    for (const n of ACTION_NAMES) {
      const d = describeAction(n);
      expect(d.desc.length).toBeGreaterThan(5);
      expect(d.group).toBeTruthy();
    }
    expect(describeAction("update_request").partialUpdate).toBeTruthy();
  });
});

describe("checkArgs", () => {
  it("thiếu / sai kiểu / trường lạ", () => {
    expect(checkArgs(spec("update_request"), {}, {})).toMatch(/requestId/);
    expect(checkArgs(spec("set_final_confirmation"), { bookingId: "x", sent: "yes" }, {})).toMatch(/true \/ false/);
    expect(checkArgs(spec("update_request"), { requestId: "x", pax: 2 }, {})).toMatch(/fields/);
    expect(checkArgs(spec("update_request"), { requestId: "x" }, { foo: 1 })).toMatch(/foo/);
    expect(checkArgs(spec("create_booking_link"), { bookingId: "x", kind: "pdf" }, {})).toMatch(/voucher/);
    expect(checkArgs(spec("update_request"), { requestId: "x" }, { pax: 3 })).toBeNull();
  });
  it("không huỷ booking / dịch vụ qua AI", () => {
    expect(checkArgs(spec("set_booking_status"), { bookingId: "x" }, { status: "CANCELLED" })).toMatch(/huỷ/);
    expect(checkArgs(spec("save_service"), { bookingId: "x" }, { status: "CANCELLED", category: "HOTEL", description: "a" })).toMatch(/huỷ/);
  });
});

describe("buildForm", () => {
  const d = createSeed();
  const r = d.requests[0];
  it("sửa 1 phần: giữ giá trị hiện tại, ghép trường AI gửi; ô trống gửi rỗng như form", () => {
    const s = spec("update_request");
    const fd = buildForm(s, s.prefill!(d, { requestId: r.id }, {}), { pax: 7, customerNotes: null });
    expect(fd.get("customerName")).toBe(r.customerName);
    expect(fd.get("pax")).toBe("7");
    expect(fd.get("customerNotes")).toBe("");
    expect(fd.get("source")).toBe(r.source ?? "");
  });
  it("ô tick và nhiều giá trị", () => {
    const s = spec("save_supplier");
    const fd = buildForm(s, undefined, { name: "NCC A", types: ["HOTEL", "TRANSPORT"], code: "" });
    expect(fd.getAll("types")).toEqual(["HOTEL", "TRANSPORT"]);
    const p = spec("save_resource");
    expect(buildForm(p, undefined, { active: true }).get("active")).toBe("on");
    expect(buildForm(p, { active: true }, { active: false }).has("active")).toBe(false);
  });
});
