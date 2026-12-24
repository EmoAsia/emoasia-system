import { describe, expect, it } from "vitest";
import { salesCalls } from "@/lib/domain/sales-calls";
import type { Task, TaskKind } from "@/lib/today";

const t = (kind: TaskKind, due: string, title = kind): Task => ({ key: `${kind}-${due}`, kind, title, detail: "", href: "#", due, urgency: 0 });

describe("khách cần liên hệ (Dashboard sales)", () => {
  it("chỉ việc liên hệ khách, khách xác nhận trước, tồn cũ không che việc hôm nay", () => {
    const out = salesCalls([
      t("follow_up", "2026-08-01"), t("send_to_ops", "2026-12-24"), t("follow_up", "2026-12-23"), t("follow_up", "2026-12-20"),
      t("payment", "2026-12-24"), t("payment", "2026-12-10"), t("new_lead", "2026-12-22"), t("confirmed", "2026-12-01"),
    ], "2026-12-23");
    expect(out.map((x) => x.key)).toEqual([
      "confirmed-2026-12-01", "new_lead-2026-12-22", "payment-2026-12-10", "payment-2026-12-24", "follow_up-2026-12-23", "follow_up-2026-12-20", "follow_up-2026-08-01",
    ]);
  });
});
