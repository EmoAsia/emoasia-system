import { addDays, todayISO } from "../domain/dates";
import type { User } from "../domain/types";

/**
 * Người dùng GIẢ theo từng vai trò (tên hư cấu) — để thử phân quyền bằng "Đăng nhập nhanh" khi chạy local.
 * Id cố định để các case trong seed-cases.ts gán sales / điều hành.
 */
const base = { rateSolo: 0, ratePairMain: 0, ratePairSub: 0, kpiTarget: 0, loginMethods: ["google", "password"], active: true } satisfies Partial<User>;
const sales = { rateSolo: 0.08, ratePairMain: 0.05, ratePairSub: 0.03 };

export const DEMO_USERS = {
  manager: { ...base, id: "u_mgr", name: "Lê Minh Quân", email: "quan.le@emoasia.demo", role: "MANAGER", teams: [] },
  salesManager: { ...base, ...sales, id: "u_sm", name: "Trần Thu Hà", email: "ha.tran@emoasia.demo", role: "SALES_MANAGER", teams: ["SALES"], codeTag: "S1", salesCode: "sales_1", kpiTarget: 150_000_000, whatsapp: "+84 900 300 001" },
  sales2: { ...base, ...sales, id: "u_s2", name: "Phạm Ngọc Anh", nickname: "Annie", email: "anh.pham@emoasia.demo", role: "SALES", teams: ["SALES"], codeTag: "S2", salesCode: "sales_2", kpiTarget: 100_000_000, whatsapp: "+84 900 300 002" },
  sales3: { ...base, ...sales, id: "u_s3", name: "Vũ Đức Long", email: "long.vu@emoasia.demo", role: "SALES", teams: ["SALES"], codeTag: "S3", salesCode: "sales_3", kpiTarget: 80_000_000, rateSolo: 0.07,
    // vừa được nâng tỷ lệ: booking chốt trước đó vẫn 6%
    rateHistory: [{ before: addDays(todayISO(), -45), solo: 0.06, main: 0.05, support: 0.03 }] },
  opsManager: { ...base, id: "u_om", name: "Nguyễn Hải Yến", email: "yen.nguyen@emoasia.demo", role: "OPS_MANAGER", teams: ["OPS"] },
  ops1: { ...base, id: "u_op1", name: "Đặng Quốc Việt", email: "viet.dang@emoasia.demo", role: "OPERATOR", teams: ["OPS"] },
  ops2: { ...base, id: "u_op2", name: "Bùi Thanh Tâm", email: "tam.bui@emoasia.demo", role: "OPERATOR", teams: ["OPS"] },
  accountant: { ...base, id: "u_acc", name: "Hoàng Mai Linh", email: "linh.hoang@emoasia.demo", role: "ACCOUNTANT", teams: ["ACCOUNTING"] },
  marketing: { ...base, id: "u_mkt", name: "Đỗ Khánh Vy", email: "vy.do@emoasia.demo", role: "MARKETING", teams: ["MARKETING"] },
  newbie: { ...base, id: "u_new", name: "Ngô Gia Bảo", email: "bao.ngo@emoasia.demo", role: "USER", teams: [], loginMethods: ["google"] },
} satisfies Record<string, User>;
