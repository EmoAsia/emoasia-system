-- Sổ thu chi: link chứng từ (hoá đơn, uỷ nhiệm chi…) của giao dịch. Chạy lại được nhiều lần.
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "attachment" TEXT;
