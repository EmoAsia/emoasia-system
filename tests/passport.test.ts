import { describe, expect, it } from "vitest";
import { driveFolderId, folderHasRef, folderScore, looksPassport, matchTraveller, mrzDigit, parseMrz, planFill, reviewPassport, tourParts, tourRefs, type RawPassport } from "@/lib/domain/passport";

const T = "2026-12-26";
// Hộ chiếu mẫu của ICAO 9303 (Utopia), không phải người thật
const L1 = "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<";
const L2 = "L898902C36UTO7408122F1204159ZE184226B<<<<<10";
const raw = (o: Partial<RawPassport> = {}): RawPassport => ({ surname: "ERIKSSON", givenNames: "ANNA MARIA", middleName: null, sex: "F", dob: "1974-08-12", passportNo: "L898902C3", passportIssued: "2007-04-16", passportExpiry: "2012-04-15", nationality: "Australia", mrzLine1: L1, mrzLine2: L2, ...o });

describe("MRZ", () => {
  it("chữ số kiểm tra theo ICAO 9303", () => {
    expect([mrzDigit("L898902C3"), mrzDigit("740812"), mrzDigit("120415")]).toEqual(["6", "2", "9"]);
  });
  it("đọc đủ tên, số, ngày", () => {
    expect(parseMrz(L1, L2, T)).toEqual({ name: "ERIKSSON ANNA MARIA", cut: false, sex: "F", passportNo: "L898902C3", dob: "1974-08-12", passportExpiry: "2012-04-15" });
  });
  it("thiếu ký tự → không dùng; trẻ em sinh 20xx", () => {
    expect(parseMrz(L1, L2.slice(1), T)).toBeUndefined();
    const kid = `${L2.slice(0, 13)}180305${mrzDigit("180305")}${L2.slice(20)}`;
    expect(parseMrz(L1, kid, T)?.dob).toBe("2018-03-05");
  });
});

describe("kiểm bản AI chép", () => {
  it("khớp hết → không có ô vàng", () => {
    expect(reviewPassport(raw(), T)).toEqual({ name: "ERIKSSON ANNA MARIA", sex: "F", dob: "1974-08-12", passportNo: "L898902C3", passportIssued: "2007-04-16", passportExpiry: "2012-04-15", nationality: "Australia", issues: {} });
  });
  it("chữ in đọc nhầm 8 → B: lấy số đã qua MRZ và báo", () => {
    const r = reviewPassport(raw({ passportNo: "LB98902C3" }), T)!;
    expect(r.passportNo).toBe("L898902C3");
    expect(r.issues.passportNo).toContain("LB98902C3");
  });
  it("MRZ đọc nhầm → giữ chữ in, đánh dấu", () => {
    const r = reviewPassport(raw({ mrzLine2: L2.replace("L898902C3", "L898902C8") }), T)!;
    expect(r.passportNo).toBe("L898902C3");
    expect(Object.keys(r.issues)).toEqual(["passportNo"]);
  });
  it("tên không có chữ số kiểm tra → so chữ in với MRZ", () => {
    expect(reviewPassport(raw({ givenNames: "ANNE MARIA" }), T)!.issues.name).toContain("ERIKSSON ANNA MARIA");
    const de = "P<D<<MUELLER<<JOERG".padEnd(44, "<").replace("P<D<<", "P<D<<");
    expect(reviewPassport(raw({ surname: "Müller", givenNames: "Jörg", mrzLine1: de }), T)!.issues.name).toBeUndefined();
  });
  it("middle name in riêng (hộ chiếu Philippines): ghép vào cuối tên, không báo lệch dù MRZ không có", () => {
    const r = reviewPassport(raw({ middleName: "Dela Cruz" }), T)!;
    expect([r.name, r.issues.name]).toEqual(["ERIKSSON ANNA MARIA DELA CRUZ", undefined]);
    // MRZ có cả middle name
    const full = reviewPassport(raw({ givenNames: "ANNA", middleName: "MARIA" }), T)!;
    expect([full.name, full.issues.name]).toEqual(["ERIKSSON ANNA MARIA", undefined]);
    // AI chép trùng vào cả hai ô
    expect(reviewPassport(raw({ middleName: "MARIA" }), T)!.name).toBe("ERIKSSON ANNA MARIA");
    // Given names đọc sai vẫn bị báo
    expect(reviewPassport(raw({ givenNames: "ANNE MARIA", middleName: "DELA CRUZ" }), T)!.issues.name).toBeTruthy();
  });
  it("đọc lại có middle name vẫn ghép đúng khách đã lưu thiếu middle name", () => {
    expect(matchTraveller({ name: "SANTOS ANA REYES" }, [{ id: "a", name: "SANTOS ANA" }, { id: "b", name: "SANTOS BEN" }])?.id).toBe("a");
  });
  it("ngày cấp: thiếu hoặc vô lý thì báo", () => {
    expect(reviewPassport(raw({ passportIssued: null }), T)!.issues).toEqual({ passportIssued: "Không đọc được" });
    for (const d of ["2027-01-01", "1970-01-01", "2012-04-15"]) expect(reviewPassport(raw({ passportIssued: d }), T)!.issues.passportIssued).toBeTruthy();
  });
  it("mất MRZ → mọi ô quan trọng cần xem lại; không có gì → bỏ", () => {
    expect(Object.keys(reviewPassport(raw({ mrzLine1: null, mrzLine2: null }), T)!.issues).sort()).toEqual(["dob", "name", "passportExpiry", "passportNo"]);
    expect(reviewPassport({ surname: null, givenNames: null, middleName: null, sex: null, dob: null, passportNo: null, passportIssued: null, passportExpiry: null, nationality: null, mrzLine1: null, mrzLine2: null }, T)).toBeUndefined();
  });
  it("ngày không có thật, quốc tịch lạ → để trống và báo", () => {
    const r = reviewPassport(raw({ mrzLine2: null, dob: "1974-02-31", nationality: "Utopia" }), T)!;
    expect([r.dob, r.nationality]).toEqual([undefined, undefined]);
    expect(r.issues.nationality).toContain("Utopia");
  });
});

describe("ghép khách, thư mục Drive", () => {
  const p = { name: "CARTER EMMA JANE", passportNo: "N1234567", dob: "1980-01-02" };
  it("ghép theo số, hoặc tên khác thứ tự; không chọn bừa", () => {
    expect(matchTraveller(p, [{ id: "a", name: "X Y", passportNo: "n1234567" }])?.id).toBe("a");
    expect(matchTraveller(p, [{ id: "b", name: "Emma Carter" }])?.id).toBe("b");
    expect(matchTraveller(p, [{ id: "c", name: "Emma" }])).toBeUndefined();
    expect(matchTraveller(p, [{ id: "d", name: "Emma Carter" }, { id: "e", name: "Jane Carter" }])).toBeUndefined();
    expect(matchTraveller(p, [{ id: "f", name: "Emma Carter", passportNo: "Z9999999" }])).toBeUndefined();
  });
  it("tên thư mục chứa code tour", () => {
    const refs = ["081226-S5-ALICE-6D-7P", "EA26-0142"];
    expect(folderHasRef("081226-s5-alice-6d-7p hộ chiếu", refs)).toBe(true);
    expect(folderHasRef("EA26-0142 Alice", refs)).toBe(true);
    expect(folderHasRef("EA26-01423", refs)).toBe(false);
    expect(folderHasRef("1081226-S5-ALICE-6D-7P", refs)).toBe(false);
    expect(folderHasRef("bất kỳ", [""])).toBe(false);
  });
  it("chỉ nhận theo code tour, không theo số booking", () => {
    const b = { id: "1", code: "081226-S5-ALICE-6D-7P", bookingNo: "EA26-0142" }, other = { id: "2", code: "090127-S2-BOB-5D-2P", bookingNo: "EA27-0001" };
    const t = tourRefs(b, [b, other]);
    expect(t.refs).toEqual([b.code]);
    expect([t.isOther(`${other.code} hộ chiếu`), t.isOther(other.bookingNo), t.isOther(b.code)]).toEqual([true, false, false]);
  });
  it("booking đã huỷ trùng code không chặn thư mục của tour", () => {
    const b = { id: "1", code: "081226S5ALICEWALKER" };
    expect(tourRefs(b, [b, { ...b, id: "2" }]).isOther(b.code)).toBe(false);
  });
  it("thư mục gần giống: tên bắt buộc, rồi sales, ngày gần, số ngày / khách; cả kiểu viết liền", () => {
    const t = tourParts({ code: "081226-S5-ALICE-6D-7P", customerName: "Ms. Alice Walker", startDate: "2026-12-08" });
    expect(t).toMatchObject({ names: ["ALICE", "ALICEWALKER"], tag: "S5", days: 6, pax: 7 });
    const order = ["150327-S5-ALICE-4D-2P", "081226-S2-ALICE-5D-7P", "101226-S5-ALICE-6D-8P"].sort((a, b) => folderScore(b, t) - folderScore(a, t));
    expect(order).toEqual(["101226-S5-ALICE-6D-8P", "081226-S2-ALICE-5D-7P", "150327-S5-ALICE-4D-2P"]);
    // Viết liền: đúng sales + ngày ăn điểm như kiểu có gạch
    expect(folderScore("091226S5ALICE", t)).toBeGreaterThan(folderScore("091226S2ALICE", t));
    expect(folderScore("NA1226S5ALICE", t)).toBeGreaterThan(folderScore("NA0627S5ALICE", t));
    // Tên khác chứa chữ giống, hoặc sales S50 không phải S5
    expect([folderScore("081226-S5-ALICEA-6D-7P", t), folderScore("081226S5MALICE", t)]).toEqual([0, 0]);
    expect(folderScore("081226-S50-ALICE", t)).toBeLessThan(folderScore("081226-S5-ALICE", t));
    const an = tourParts({ code: "081226-AN-GRACE-6D-7P", customerName: "Grace", startDate: "2026-12-08" });
    expect(folderScore("081226ANGRACE", an)).toBeGreaterThan(4);
    // Code tour kiểu mới tìm được thư mục ghi cả họ tên lẫn chỉ tên
    const neu = tourParts({ code: "081226ANGRACELEE", customerName: "Ms. Grace Lee", startDate: "2026-12-08" });
    expect(neu).toMatchObject({ names: ["GRACELEE", "GRACE"], tag: "AN" });
    expect([folderScore("081226ANGRACELEE", neu), folderScore("081226-AN-GRACE-6D-7P", neu)]).toEqual([5, 5]);
    expect(tourParts({ code: "code cũ", customerName: "Ms. Đào Lan", startDate: "2026-12-08" }).names).toEqual(["DAOLAN", "DAO"]);
  });
  it("link thư mục, tên nhắc hộ chiếu", () => {
    expect(driveFolderId("https://drive.google.com/drive/u/0/folders/1AbC_def-GHIjklmn?usp=sharing")).toBe("1AbC_def-GHIjklmn");
    expect(driveFolderId("https://example.com")).toBeUndefined();
    expect([looksPassport("Hộ chiếu"), looksPassport("PASSPORT - Alice.jpg"), looksPassport("Invoice.pdf")]).toEqual([true, true, false]);
  });
});

describe("tự lưu hộ chiếu (planFill)", () => {
  const row = (name: string, no: string, o = {}) => ({ name, sex: "F" as const, dob: "1980-01-02", passportNo: no, passportIssued: "2020-01-01", passportExpiry: "2030-01-01", nationality: "Australia", issues: {}, ...o });
  const trip = { pax: 3, startDate: "2027-01-10" };
  const plan = (rows: ReturnType<typeof row>[], known: { id: string; name: string; dob?: string; passportNo?: string }[] = [], t = trip) => planFill(rows, known, t).map((p) => ("why" in p ? p.why : p.travellerId ?? "new"));
  it("ô vàng, thiếu số, hết hạn → không tự lưu", () => {
    expect(plan([row("A B", "N1", { issues: { dob: "x" } }), row("C D", "", {}), row("E F", "N3", { passportExpiry: "2026-12-31" }), row("G H", "N4")])).toEqual(["unclear", "unclear", "expired", "new"]);
  });
  it("khớp khách có sẵn; khách đã có số khác thì không ghi đè", () => {
    const known = [{ id: "1", name: "Emma Carter" }, { id: "2", name: "CARTER JOHN", passportNo: "OLD1", dob: "1980-01-02" }];
    expect(plan([row("CARTER EMMA JANE", "N1"), row("CARTER JOHN", "N2")], known)).toEqual(["1", "otherPassport"]);
  });
  it("có thể trùng khách ghi tên tắt → không thêm mới", () => {
    expect(plan([row("CARTER EMMA", "N1")], [{ id: "1", name: "Emma" }])).toEqual(["maybeSame"]);
    // Khách kia đã có hộ chiếu rồi thì chỉ là người cùng họ
    expect(plan([row("CARTER EMMA", "N1")], [{ id: "1", name: "CARTER JOHN", passportNo: "X1" }])).toEqual(["new"]);
  });
  it("không thêm quá số khách; hai ảnh cùng hộ chiếu tính một; cả nhà cùng họ vẫn thêm đủ", () => {
    expect(plan([row("LEE A", "N1"), row("LEE A", "N1"), row("LEE BO", "N2", { dob: "1990-01-01" }), row("KIM C", "N3"), row("PARK D", "N4")])).toEqual(["new", "new-0", "new", "new", "full"]);
  });
});
