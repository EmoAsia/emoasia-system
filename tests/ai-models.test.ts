import { describe, expect, it } from "vitest";
import { DEFAULT_AI_MODEL, aiModelFor, aiModelLabel, cleanAiModels } from "../src/lib/domain/ai-models";

describe("aiModelFor", () => {
  it("mặc định Haiku cho mọi tác vụ", () => {
    expect(DEFAULT_AI_MODEL).toBe("claude-haiku-5-5");
    expect(aiModelFor(undefined, "passport")).toBe("claude-haiku-5-5");
    expect(aiModelFor({ aiModels: {} }, "quotePlan")).toBe("claude-haiku-5-5");
  });
  it("lấy model Quản trị chọn; id lạ → mặc định", () => {
    expect(aiModelFor({ aiModels: { passport: "claude-sonnet-5-6" } }, "passport")).toBe("claude-sonnet-5-6");
    expect(aiModelFor({ aiModels: { passport: "claude-sonnet-5-6" } }, "ticket")).toBe("claude-haiku-5-5");
    expect(aiModelFor({ aiModels: { lead: "gpt-x" } }, "lead")).toBe("claude-haiku-5-5");
  });
});

describe("cleanAiModels", () => {
  it("giữ tác vụ + model hợp lệ, bỏ ô mặc định và tác vụ lạ", () => {
    expect(cleanAiModels({ passport: "claude-sonnet-5-6", ticket: "claude-haiku-5-5", lead: "bad", other: "claude-opus-5-5", quotePlan: "claude-opus-5-5" }))
      .toEqual({ passport: "claude-sonnet-5-6", quotePlan: "claude-opus-5-5" });
  });
});

describe("aiModelLabel", () => {
  it("tên ngắn, id lạ hiện nguyên", () => {
    expect(aiModelLabel("claude-sonnet-5-5")).toBe("Sonnet 5.5");
    expect(aiModelLabel("x-model")).toBe("x-model");
  });
});
