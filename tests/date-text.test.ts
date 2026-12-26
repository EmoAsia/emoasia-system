import { describe, expect, it , vi } from "vitest";
import { fmtDateTime } from "@/lib/domain/dates";
import { dateText, parseDateText } from "@/lib/domain/date-text";

const p = (t: string, o = {}) => parseDateText(t, { today: "2026-12-26", ...o });

describe("ô ngày dd/mm/yyyy", () => {
  it("luôn đọc ngày trước, tháng sau", () => {
    for (const t of ["11/3/2027", "11/03/2027", "11-3-27", "11.3.2027", "11 3 2027", "11032027", "110327", "2027-03-11"]) expect(p(t), t).toBe("2027-03-11");
    expect(p("03/11/2027")).toBe("2027-11-03");
  });
  it("ngày không có thật thì không nhận", () => {
    for (const t of ["31/2/2027", "29/2/2027", "12/13/2027", "32/1", "abc", "1", "12/2/2", "1/1/0001"]) expect(p(t), t).toBeUndefined();
    expect(p("29/2/2028")).toBe("2028-02-29");
  });
  it("không ghi năm: lấy lần sắp tới, ngày vừa qua vẫn là năm nay", () => {
    expect(p("5/1")).toBe("2027-01-05");
    expect(p("5/8/")).toBe("2027-08-05");
    expect(p("20/12")).toBe("2026-12-20");
    expect(p("28/12", { today: "2027-01-03" })).toBe("2026-12-28");
  });
  it("không ghi năm mà có giới hạn: chọn năm trong khoảng", () => {
    expect(p("10/6", { max: "2026-12-26" })).toBe("2026-06-10");
    expect(p("20/12", { min: "2026-12-26" })).toBe("2027-12-20");
  });
  it("năm 2 chữ số: ngày sinh thế kỷ trước", () => expect(p("7/9/85")).toBe("1985-09-07"));
  it("hiện ra dd/mm/yyyy, giá trị lạ thì trống", () => {
    expect(dateText("2027-03-11")).toBe("11/03/2027");
    expect([dateText(""), dateText(undefined), dateText("2027-03")]).toEqual(["", "", ""]);
  });
});

describe("fmtDateTime", () => {
  it("giờ Việt Nam, chỉ kèm năm khi khác năm nay", () => {
    vi.useFakeTimers({ now: new Date("2026-12-26T03:00:00Z") });
    expect(fmtDateTime("2026-12-14T09:05:00Z")).toBe("14/12 16:05");
    expect(fmtDateTime("2026-12-13T18:30:00Z")).toBe("14/12 01:30");
    expect(fmtDateTime(new Date("2025-01-02T02:00:00Z"))).toBe("02/01/2025 09:00");
    vi.useRealTimers();
  });
});
