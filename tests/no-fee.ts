import { sql } from "@/lib/data/sql";

/** Dữ liệu mẫu tự thêm phí OnePay vào invoice mới; test số tiền theo giá bán thì tắt đi cho dễ tính tay */
export const noInvoiceFee = async () => { await (await sql()).query(`UPDATE app.setting SET value = value || '{"invoiceFeeMethod":""}'::jsonb`); };
