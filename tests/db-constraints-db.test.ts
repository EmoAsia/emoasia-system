import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { OPS_STATUSES, REQUEST_STATUSES, SERVICE_STATUSES } from "@/lib/domain/types";

vi.setConfig({ testTimeout: 60_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);

describe("database chặn dữ liệu vô lý (db/0185)", () => {
  it("danh sách trạng thái trong CHECK khớp hằng số của app", async () => {
    const list = async (name: string) => {
      const [r] = await q<{ d: string }>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = $1", [name]);
      return [...r.d.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();
    };
    expect(await list("booking_ops_status_chk")).toEqual([...OPS_STATUSES].sort());
    expect(await list("request_status_chk")).toEqual([...REQUEST_STATUSES].sort());
    expect(await list("ops_service_status_chk")).toEqual([...SERVICE_STATUSES].sort());
  });

  it("ngày về trước ngày đến, số khách / giá âm, một request nối hai booking, đề nghị 0 đồng: không ghi được", async () => {
    const d = await db(), b = d.bookings.find((x) => x.requestId)!, other = d.bookings.find((x) => x.id !== b.id)!, s = d.services[0];
    const bad = async (t: string, p: unknown[]) => q(t, p).then(() => "ghi được", (e: Error) => /constraint/.exec(e.message)?.[0]);
    expect(await bad("UPDATE app.booking SET end_date = start_date - 1 WHERE id = $1", [b.id])).toBe("constraint");
    expect(await bad("UPDATE app.booking SET adults = -1 WHERE id = $1", [b.id])).toBe("constraint");
    expect(await bad("UPDATE app.booking SET land_tour_vn = -1 WHERE id = $1", [b.id])).toBe("constraint");
    expect(await bad("UPDATE app.booking SET ops_status = 'ABC' WHERE id = $1", [b.id])).toBe("constraint");
    expect(await bad("UPDATE app.request SET status = 'HELLO' WHERE id = $1", [b.requestId])).toBe("constraint");
    expect(await bad("UPDATE app.booking SET request_id = $2 WHERE id = $1", [other.id, b.requestId])).toBe("constraint");
    expect(await bad("UPDATE app.ops_service SET unit_price = -5 WHERE id = $1", [s.id])).toBe("constraint");
    expect(await bad("UPDATE app.payment_request_line SET amount = 0 WHERE id = (SELECT id FROM app.payment_request_line LIMIT 1)", [])).toBe("constraint");
  });
});
