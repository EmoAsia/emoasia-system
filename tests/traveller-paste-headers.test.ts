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
