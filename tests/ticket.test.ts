import { describe, expect, it } from "vitest";
import { findSameFlight, looksTicket, matchPassenger, mergePnr, reviewFlight, type RawFlight } from "@/lib/domain/ticket";

const raw = (o: Partial<RawFlight> = {}): RawFlight => ({ flightNo: "PR 591", depAirport: "MNL", arrAirport: "HAN", airportFromName: false, depDate: "2027-01-10", depTime: "21:40", arrDate: "2027-01-11", arrTime: "00:05", pnr: "abc123", passengers: ["DELACRUZ/MARIACLARA MS"], ...o });
const T = "2027-01-11";

describe("kiểm chuyến AI chép từ vé", () => {
  it("bay qua đêm, chuẩn hoá mã chuyến / PNR", () => {
    expect(reviewFlight(raw(), T)).toEqual({ flightNo: "PR591", depAirport: "MNL", arrAirport: "HAN", depDate: "2027-01-10", depTime: "21:40", arrDate: "2027-01-11", arrTime: "00:05", pnr: "ABC123", passengers: ["DELACRUZ/MARIACLARA MS"], issues: {} });
  });
  it("vé không in năm → năm gần ngày tour, qua giao thừa vẫn đúng, có nhắc", () => {
    const r = reviewFlight(raw({ depDate: "--12-31", arrDate: "--01-01" }), "2027-01-01")!;
    expect([r.depDate, r.arrDate]).toEqual(["2026-12-31", "2027-01-01"]);
    expect(Object.keys(r.issues).sort()).toEqual(["arrDate", "depDate"]);
  });
  it("không in ngày đến: giờ đến nhỏ hơn giờ bay → hôm sau, có nhắc", () => {
    expect(reviewFlight(raw({ arrDate: null }), T)).toMatchObject({ arrDate: "2027-01-11", issues: { arrDate: "Vé không in ngày đến" } });
    expect(reviewFlight(raw({ arrDate: null, depTime: "9:05", arrTime: "11:20" }), T)).toMatchObject({ depTime: "09:05", arrDate: "2027-01-10" });
  });
  it("chặng nối chuyến ngoài Việt Nam bỏ qua; ô trống / sai dạng bị báo", () => {
    expect(reviewFlight(raw({ depAirport: "MNL", arrAirport: "BKK" }), T)).toBeUndefined();
    const r = reviewFlight(raw({ flightNo: "591", depTime: null, airportFromName: true }), T)!;
    expect(Object.keys(r.issues).sort()).toEqual(["arrAirport", "depAirport", "depTime", "flightNo"]);
    expect(reviewFlight(raw({ depAirport: "SGN", arrAirport: "HAN", depTime: "10:00", arrDate: "2027-01-10", arrTime: "09:00" }), T)!.issues.arrTime).toBeTruthy();
    expect(reviewFlight(raw({ flightNo: null, depAirport: null, arrAirport: null, depDate: null }), T)).toBeUndefined();
  });
});

describe("ghép hành khách, chuyến, thư mục", () => {
  const xs = [{ id: "1", name: "DELA CRUZ MARIA CLARA SANTOS" }, { id: "2", name: "John Paul Smith" }, { id: "3", name: "SMITH JANE" }, { id: "4", name: "NGUYEN AN" }, { id: "5", name: "NGUYEN ANH" }];
  const id = (n: string) => matchPassenger(n, xs)?.id;
  it("họ tên viết liền, danh xưng, đảo thứ tự, thiếu middle name", () => {
    expect(id("DELACRUZ/MARIACLARA MS")).toBe("1");
    expect(id("DELACRUZ/MARIACLARAMS")).toBe("1");
    expect(id("SMITH/JOHNPAUL MR")).toBe("2");
    expect(id("Mr John Paul Smith")).toBe("2");
    expect(id("SMITH / JANE MRS (ADT)")).toBe("3");
  });
  it("NGUYEN AN không nhầm sang NGUYEN ANH; chỉ có họ hoặc người lạ → không ghép", () => {
    expect([id("NGUYEN/AN MR"), id("NGUYEN/ANH MS")]).toEqual(["4", "5"]);
    expect([id("SMITH"), id("LEE/BRUCE MR"), id("")]).toEqual([undefined, undefined, undefined]);
  });
  it("cùng chuyến dù mã viết khác; PNR gộp", () => {
    expect(findSameFlight({ flightNo: "VN 0123", depDate: T }, [{ flightNo: "VN123", depDate: T }])).toBeTruthy();
    expect(findSameFlight({ flightNo: "VN123", depDate: "2027-01-12" }, [{ flightNo: "VN123", depDate: T }])).toBeUndefined();
    expect(mergePnr("ABC123, XYZ789", "ABC123", undefined, "QQQ111")).toBe("ABC123, XYZ789, QQQ111");
  });
  it("thư mục vé máy bay, không lấy vé xe", () => {
    expect(["Flight ticket", "FLIGHT HCMC - HN", "FLIGHT TICKETS - MS A.pdf", "Vé máy bay", "E-ticket.pdf"].map(looksTicket)).toEqual([true, true, true, true, true]);
    expect(["Bus tickets", "Bus ticket - 8C3HUZ", "Vé xe Sapa", "PASSPORT", "Invoice.pdf", "Bus ticket e-ticket.pdf"].map(looksTicket)).toEqual([false, false, false, false, false, false]);
  });
});
