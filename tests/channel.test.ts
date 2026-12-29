import { describe, expect, it } from "vitest";
import { readChannel } from "@/lib/channel-field";
import { channelFilterValues, channelOfSource, channelSettings, channelTag, forChannel, tourChannel, type Channel } from "@/lib/domain/channel";
import { marginFromMarkup, minMarginFor } from "@/lib/domain/finance";
import { channelGroups, type FigureView } from "@/lib/domain/tour-figures";
import type { Customer, Settings } from "@/lib/domain/types";

const s = { minMarginB2C: 17, minMarginGroup10: 15, minMarginGroup20: 12 } as Settings;
const people = [{ id: "ag", name: "Đại lý", agency: true }, { id: "guest", name: "Khách" }] as Customer[];

describe("kênh bán", () => {
  it("mức lãi: B2C theo cỡ đoàn như cũ, B2B và OTA một mức, sửa được ở Thông số", () => {
    const at = (c: Channel | undefined, set = s) => [2, 10, 25].map((n) => minMarginFor(n, channelSettings(set, c)));
    expect(at(undefined)).toEqual([17, 15, 12]);
    expect(at("B2C")).toEqual([17, 15, 12]);
    expect(at("B2B")).toEqual([11.11, 11.11, 11.11]);
    expect(at("OTA")).toEqual([47.06, 47.06, 47.06]);
    expect(at("B2B", { ...s, minMarginB2B: 0 })).toEqual([0, 0, 0]);
    expect(s.minMarginB2C).toBe(17);
    // Mức mặc định = 10% và 32% trên giá bán
    expect([at("B2B")[0], at("OTA")[0]].map((m) => Math.round(marginFromMarkup(m)))).toEqual([10, 32]);
  });
  it("ô Kênh bán + Đối tác: chưa chọn kênh thì theo nguồn; đối tác phải là Đại lý và chỉ đi với B2B", () => {
    expect([channelOfSource("B2B"), channelOfSource(" b2b "), channelOfSource("OTA"), channelOfSource("Website"), channelOfSource()]).toEqual(["B2B", "B2B", "OTA", "B2C", "B2C"]);
    expect(readChannel({ source: "B2B" }, people)).toEqual({ channel: "B2B" });
    expect(readChannel({ channel: "B2C", source: "B2B" }, people)).toEqual({ channel: "B2C" });
    expect(readChannel({ partnerId: "ag" }, people)).toEqual({ channel: "B2B", partnerId: "ag" });
    expect(readChannel({ channel: "OTA", partnerId: "ag" }, people)).toEqual({ channel: "OTA" });
    expect(readChannel({ channel: "B2B", partnerId: "guest" }, people)).toHaveProperty("error");
  });
  it("nhãn, ô lọc, thứ tự tour", () => {
    expect([channelTag("B2C"), channelTag(undefined), channelTag("OTA"), channelTag("B2B", "ABC")]).toEqual(["", "", "OTA", "B2B · ABC"]);
    expect(channelFilterValues("B2B", "ag")).toEqual(["B2B", "p:ag"]);
    const tours = [{ id: 1 }, { id: 2, channels: ["OTA"] as Channel[] }, { id: 3, channels: ["B2C", "B2B"] as Channel[] }];
    expect(forChannel(tours, "OTA").map((t) => t.id)).toEqual([2, 1, 3]);
    expect(forChannel(tours, "B2C").map((t) => t.id)).toEqual([1, 3, 2]);
    expect([tourChannel(), tourChannel(["OTA"]), tourChannel(["B2B", "B2C"])]).toEqual(["B2C", "OTA", "B2C"]);
  });
  it("Tổng quan theo kênh: đủ mọi booking, B2B tách từng đại lý", () => {
    const v = (channel?: Channel, partnerId?: string) => ({ booking: { channel, partnerId } }) as unknown as FigureView;
    const g = channelGroups([v("OTA"), v("B2B"), v(), v("B2B", "ag"), v("B2C")], new Map([["ag", "ABC"]]));
    expect(g.map((x) => [x.label, x.views.length])).toEqual([["B2C", 2], ["B2B · ABC", 1], ["B2B · chưa ghi đối tác", 1], ["OTA", 1]]);
  });
});
