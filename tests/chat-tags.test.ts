import { describe, expect, it } from "vitest";
import { guessTagGroup, listTags, shortTag, sortTags, tagChange, tagTone, type ChatTag } from "@/lib/domain/chat-tags";

const NAMES = ["Revise - CT mới", "Chờ báo giá", "Đã gửi báo giá", "FO1-HOT LEADS", "FO3", "FO5", "FO7", "FO10", "FO15", "FO30-Last", "Chờ cọc", "Booked", "Lost - Compe", "VMB-Ưu tiên", "VIP - 10D", "Group Đoàn", "B2B", "Đc Giới thiệu", "Need followup",
  "5D4N - SP", "5D4N - ĐN", "6D5N - NOR", "7D6N - NC", "4D3N - ĐN", "4D3N - SP", "High priority", "Add FB", "Lost - Cancel", "Lost - NoReply"];
const tags: ChatTag[] = NAMES.map((text, i) => ({ id: i + 1, text, group: guessTagGroup(text), position: i }));
const id = (t: string) => tags.find((x) => x.text === t)!.id;

describe("nhóm tag Pancake", () => {
  it("29 tag thật vào đúng nhóm, đúng thứ tự, tên ngắn", () => {
    const of = (g: string) => sortTags(tags).filter((t) => t.group === g).map(shortTag);
    expect(of("STAGE")).toEqual(["Chờ báo giá", "Đã gửi báo giá", "Revise - CT mới", "Chờ cọc", "Booked"]);
    expect(of("FOLLOW_UP")).toEqual(["1", "3", "5", "7", "10", "15", "30"]);
    expect(of("LOST")).toEqual(["Compe", "Cancel", "NoReply"]);
    expect(of("PROGRAM")).toHaveLength(7);
    expect(of("LABEL")).toEqual(["VMB-Ưu tiên", "Group Đoàn", "B2B", "Đc Giới thiệu", "Need followup", "High priority", "Add FB"]);
    expect(guessTagGroup("FO20")).toBe("FOLLOW_UP");
  });
  it("nhóm chọn một: gỡ mọi tag khác cùng nhóm; nhãn thì không; bỏ chọn chỉ gỡ tag đó", () => {
    expect(tagChange(tags, [id("FO3"), id("FO7"), id("Đã gửi báo giá")], id("FO5"), true)).toEqual({ add: [id("FO5")], remove: [id("FO3"), id("FO7")] });
    expect(tagChange(tags, [id("B2B")], id("Group Đoàn"), true)).toEqual({ add: [id("Group Đoàn")], remove: [] });
    expect(tagChange(tags, [id("FO3"), id("FO5")], id("FO5"), true)).toEqual({ add: [], remove: [id("FO3")] });
    expect(tagChange(tags, [id("FO3")], id("FO3"), false)).toEqual({ add: [], remove: [id("FO3")] });
  });
  it("danh sách: Lost, tình trạng, follow-up đứng trước chương trình", () => {
    const pick = ["5D4N - SP", "FO3", "Đã gửi báo giá", "Lost - Cancel"].map((t) => tags.find((x) => x.text === t)!);
    expect(listTags(pick).map((t) => t.text)).toEqual(["Lost - Cancel", "Đã gửi báo giá", "FO3", "5D4N - SP"]);
  });
  it("màu: chữ luôn đọc được; thiếu / sai màu vẫn có nền", () => {
    expect(tagTone("#2cf572")).toEqual({ bg: "#2cf572", fg: "#10151f" });
    expect(tagTone("#ff0000").fg).toBe("#ffffff");
    expect(tagTone("#fff").fg).toBe("#10151f");
    for (const c of [undefined, "red", "#000000"]) expect(tagTone(c).bg).toMatch(/^#[0-9a-f]{6}$/);
  });
});
