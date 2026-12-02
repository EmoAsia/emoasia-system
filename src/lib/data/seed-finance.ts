/** Quỹ / tài khoản mẫu cho bản demo (giống danh sách mặc định trong db/0103_finance.sql) */
import type { FinAccount } from "../domain/accounting";

export const DEMO_ACCOUNTS: Omit<FinAccount, "id">[] = [
  { name: "Tiền mặt văn phòng", kind: "CASH", currency: "VND", ledgerCode: "1111", active: true, sort: 10 },
  { name: "TK công ty VND", kind: "BANK", currency: "VND", ledgerCode: "1121", active: true, sort: 20 },
  { name: "TK công ty USD", kind: "BANK", currency: "USD", ledgerCode: "1122", active: true, sort: 30 },
  { name: "OnePay", kind: "GATEWAY", currency: "VND", ledgerCode: "1131", active: true, sort: 40 },
  { name: "9Pay", kind: "GATEWAY", currency: "VND", ledgerCode: "1131", active: true, sort: 50 },
  { name: "Wise", kind: "GATEWAY", currency: "USD", ledgerCode: "1131", active: true, sort: 60 },
  { name: "Western Union", kind: "GATEWAY", currency: "USD", ledgerCode: "1131", active: true, sort: 70 },
  { name: "POS thẻ", kind: "POS", currency: "VND", ledgerCode: "1131", active: true, sort: 80 },
  { name: "TK cá nhân", kind: "PERSONAL", currency: "VND", active: true, sort: 90 },
];
