import { describe, expect, it } from "vitest";
import { birthdayNotice, tripBirthdays } from "@/lib/domain/birthday";
import { opsTasks } from "@/lib/domain/ops-tasks";

const t = (name: string, dob?: string, birthdayDone?: string) => ({ id: name, name, dob, birthdayDone });
const trip = { startDate: "2026-12-28", endDate: "2027-01-03" };

describe("sinh nhật trong ngày tour", () => {
  it("đúng ngày đầu / cuối, qua năm mới, tuổi tròn; ngoài tour hoặc không có ngày sinh thì không", () => {
    const r = tripBirthdays([t("A", "1981-12-28"), t("B", "1990-01-03"), t("C", "1990-01-04"), t("D"), t("E", "sai"), t("F", "2026-12-30")], trip);
    expect(r.map((x) => [x.name, x.date, x.age, x.day])).toEqual([["A", "2026-12-28", 45, 1], ["B", "2027-01-03", 37, 7]]);
  });
  it("sinh 29/02: năm nhuận đúng ngày, năm thường tính 28/02", () => {
    expect(tripBirthdays([t("A", "2000-02-29")], { startDate: "2027-02-25", endDate: "2027-03-02" })[0]).toMatchObject({ date: "2027-02-28", age: 27 });
    expect(tripBirthdays([t("A", "2000-02-29")], { startDate: "2028-02-25", endDate: "2028-03-02" })[0]).toMatchObject({ date: "2028-02-29", age: 28 });
  });
  it("đã chuẩn bị xong gắn với ngày: tour dời năm khác thì nhắc lại", () => {
    expect(tripBirthdays([t("A", "1981-12-30", "2026-12-30")], trip)[0].done).toBe(true);
    expect(tripBirthdays([t("A", "1981-12-30", "2026-12-30")], { startDate: "2027-12-28", endDate: "2028-01-02" })[0].done).toBe(false);
  });
  it("câu thông báo", () => {
    expect(birthdayNotice([t("ANN LEE", "1981-12-30"), t("BO", "1990-05-05")], trip)).toBe(". Sinh nhật trong tour: 30/12 ANN LEE (45 tuổi)");
    expect(birthdayNotice([t("BO", "1990-05-05")], trip)).toBe("");
  });
  it("Việc cần làm: nhắc trước 5 ngày, một dòng mỗi tour, xong hoặc đã qua thì thôi", () => {
    const b = { id: "b", customerName: "K", bookingNo: "EA26-0001", ...trip, opsStatus: "IN_PROGRESS", status: "ACTIVE" } as never;
    const run = (today: string, xs: ReturnType<typeof t>[]) => opsTasks([{ booking: b, services: [], deadlines: [], travellers: xs }], today).filter((x) => x.kind === "BIRTHDAY").map((x) => [x.date, x.detail, x.left]);
    const two = [t("A", "1981-12-30"), t("B", "1990-12-31")];
    expect(run("2026-12-24", two)).toEqual([]);
    expect(run("2026-12-26", two)).toEqual([["2026-12-30", "30/12 A (45 tuổi), 31/12 B (36 tuổi)", 4]]);
    expect(run("2026-12-31", two)).toEqual([["2026-12-31", "31/12 B (36 tuổi)", 0]]);
    expect(run("2026-12-30", [t("A", "1981-12-30", "2026-12-30")])).toEqual([]);
  });
});
