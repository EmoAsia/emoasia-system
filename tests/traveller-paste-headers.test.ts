import { describe, expect, it } from "vitest";
import { parseTravellers } from "@/lib/domain/traveller-paste";

const names = (t: string) => parseTravellers(t).rows.map((r) => r.name);
describe("dán danh sách khách: tiêu đề cột hay gặp", () => {
  it("họ và tên ở hai cột riêng → ghép đủ", () => {
    expect(names("No\tSurname\tName\tDOB\tPassport No\n1\tSMITH\tJohn\t12/03/1990\tN1234567")).toEqual(["SMITH JOHN"]);
    expect(names("STT\tHọ\tTên\n1\tNGUYEN\tVAN AN")).toEqual(["NGUYEN VAN AN"]);
    expect(names("Họ và tên đệm\tTên\tNgày sinh\nNGUYEN VAN\tAN\t01/02/1990")).toEqual(["NGUYEN VAN AN"]);
    expect(names("Surname\tGiven names\tNationality\nSMITH\tJohn Paul\tAustralia")).toEqual(["SMITH JOHN PAUL"]);
  });
  it("“Full name (as in passport)” là cột tên, không phải số hộ chiếu", () => {
    const r = parseTravellers("No\tFull name (as in passport)\tPassport No\tPassport expiry\n1\tJOHN SMITH\tN1234567\t01/02/2030").rows;
    expect(r.map((x) => [x.name, x.passportNo, x.passportExpiry])).toEqual([["JOHN SMITH", "N1234567", "2030-02-01"]]);
    expect(names("STT\tHọ tên theo hộ chiếu\tNgày sinh\n1\tTRAN THI B\t01/02/1990")).toEqual(["TRAN THI B"]);
  });
  it("nước cấp hộ chiếu không phải quốc tịch", () => {
    expect(parseTravellers("Name\tIssuing country\tNationality\nJOHN\tUSA\tAustralia").rows[0].nationality).toBe("Australia");
  });
});

describe("dán danh sách khách: ngày kiểu Mỹ, ô gộp, cột Title, dấu phẩy", () => {
  const today = new Date("2026-12-26T00:00:00Z");
  it("một ô chỉ hợp lệ theo tháng / ngày thì cả cột (và cột ngày chưa rõ bên cạnh) đọc tháng / ngày", () => {
    const r = parseTravellers("Name\tDOB\tPassport expiry\nJohn Sample\t03/04/1980\t11/05/2030\nAnn Sample\t07/22/1982\t10/09/2030", today);
    expect(r.rows.map((x) => [x.dob, x.passportExpiry])).toEqual([["1980-03-04", "2030-11-05"], ["1982-07-22", "2030-10-09"]]);
    expect(r).toMatchObject({ order: "MDY", unclear: false, badDates: 0 });
  });
  it("không ô nào rõ: giữ ngày / tháng, báo để người dán chọn", () => {
    const t = "Name\tDOB\nJohn Sample\t03/04/1980\nAnn Sample\t05/06/1982";
    expect(parseTravellers(t, today)).toMatchObject({ unclear: true, rows: [{ dob: "1980-04-03" }, { dob: "1982-06-05" }] });
    expect(parseTravellers(t, today, "MDY")).toMatchObject({ unclear: true, rows: [{ dob: "1980-03-04" }, { dob: "1982-05-06" }] });
  });
  it("cột mâu thuẫn: ô không đọc được chuyển vào ghi chú và được đếm", () => {
    const r = parseTravellers("Name\tDOB\nJohn Sample\t22/07/1980\nAnn Sample\t07/22/1982", today);
    expect(r).toMatchObject({ unclear: true, badDates: 1 });
    expect(r.rows[1]).toMatchObject({ dob: undefined, note: "Ngày sinh: 07/22/1982" });
  });
  it("ngày chỉ đọc được theo ngày / tháng thì bỏ qua lựa chọn", () => {
    expect(parseTravellers("Name\tDOB\nJohn Sample\t22/07/1980\nAnn Sample\t03/04/1982", today, "MDY").rows[1].dob).toBe("1982-04-03");
  });
  it("ô Phòng gộp: dòng dưới cùng phòng tới khi đủ người; phòng đơn không điền xuống", () => {
    const rooms = parseTravellers("Name\tRoom\nA One\tR1 TWN\nB Two\t\nC Three\t\nD Four\tR2 SGL\nE Five\t", today).rows.map((x) => x.room);
    expect(rooms).toEqual(["R1 TWN", "R1 TWN", undefined, "R2 SGL", undefined]);
  });
  it("cột Title là giới tính", () => {
    expect(parseTravellers("Title\tName\nMs\tAnn Sample\nMr\tJohn Sample", today).rows.map((x) => x.sex)).toEqual(["F", "M"]);
  });
  it("dòng cách nhau bằng dấu phẩy; “họ, tên” vẫn là một tên", () => {
    expect(parseTravellers("John Sample, M, 03/14/1980, 548812345", today).rows[0]).toMatchObject({ name: "JOHN SAMPLE", sex: "M", dob: "1980-03-14", passportNo: "548812345" });
    expect(parseTravellers("SAMPLE, JOHN\nSAMPLE, ANN", today).rows.map((x) => x.name)).toEqual(["SAMPLE, JOHN", "SAMPLE, ANN"]);
  });
});
