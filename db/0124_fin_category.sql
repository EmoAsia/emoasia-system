-- Chi phí công ty & kết quả kinh doanh (lãi ròng) — xem docs/SETTLEMENT.md "Chi phí công ty & KQKD"
-- Chỉ THÊM bảng / cột + nạp danh mục mặc định. Không đổi dữ liệu cũ.

-- ---------- Danh mục thu / chi ngoài tour ----------
-- direction: IN (tiền vào quỹ) | OUT (tiền ra quỹ)
-- pl_group: nhóm trên báo cáo kết quả kinh doanh
--   SELLING  chi phí bán hàng (641)       ADMIN  chi phí quản lý DN (642)
--   FINANCE  doanh thu / chi phí tài chính (515 / 635)
--   OTHER    thu nhập / chi phí khác (711 / 811)
--   NON_PL   không vào lãi lỗ: trả lương đã hạch toán, nộp thuế, góp vốn, vay / trả gốc vay…
CREATE TABLE "app"."fin_category" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "direction" TEXT NOT NULL,
  "pl_group" TEXT NOT NULL,
  -- TK kế toán khi xuất MISA (TK Nợ cho khoản chi, TK Có cho khoản thu)
  "ledger_code" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sort" INTEGER NOT NULL DEFAULT 0,
  "note" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "fin_category_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fin_category_direction_chk" CHECK ("direction" IN ('IN', 'OUT')),
  CONSTRAINT "fin_category_group_chk" CHECK ("pl_group" IN ('SELLING', 'ADMIN', 'FINANCE', 'OTHER', 'NON_PL')),
  CONSTRAINT "fin_category_selling_admin_out_chk" CHECK ("pl_group" NOT IN ('SELLING', 'ADMIN') OR "direction" = 'OUT'),
  CONSTRAINT "fin_category_name_chk" CHECK (length(btrim("name")) > 0)
);
CREATE UNIQUE INDEX "fin_category_name_key" ON "app"."fin_category"(lower("name"));

-- Mặc định theo hệ thống TK TT200 (cùng hệ với TK đang dùng khi xuất MISA) — kế toán sửa được ở Kế toán › Quỹ & danh mục
INSERT INTO "app"."fin_category" ("name", "direction", "pl_group", "ledger_code", "sort") VALUES
  ('Quảng cáo & marketing', 'OUT', 'SELLING', '6417', 10),
  ('Hoa hồng đại lý / cộng tác viên ngoài', 'OUT', 'SELLING', '6417', 20),
  ('Hội chợ, famtrip, quà tặng khách', 'OUT', 'SELLING', '6418', 30),
  ('Chi phí bán hàng khác', 'OUT', 'SELLING', '6418', 40),
  ('Thuê văn phòng', 'OUT', 'ADMIN', '6427', 110),
  ('Điện, nước, internet, điện thoại', 'OUT', 'ADMIN', '6427', 120),
  ('Phần mềm & dịch vụ online', 'OUT', 'ADMIN', '6427', 130),
  ('Văn phòng phẩm, công cụ dụng cụ', 'OUT', 'ADMIN', '6423', 140),
  ('Bảo hiểm phần công ty đóng', 'OUT', 'ADMIN', '6421', 150),
  ('Tiếp khách, công tác phí', 'OUT', 'ADMIN', '6428', 160),
  ('Phí ngân hàng', 'OUT', 'ADMIN', '6427', 170),
  ('Thuế, phí, lệ phí (môn bài…)', 'OUT', 'ADMIN', '6425', 180),
  ('Dịch vụ kế toán, pháp lý, tư vấn', 'OUT', 'ADMIN', '6427', 190),
  ('Chi phí quản lý khác', 'OUT', 'ADMIN', '6428', 200),
  ('Lãi tiền gửi', 'IN', 'FINANCE', '515', 310),
  ('Lãi chênh lệch tỷ giá', 'IN', 'FINANCE', '515', 320),
  ('Lỗ chênh lệch tỷ giá', 'OUT', 'FINANCE', '635', 330),
  ('Lãi vay phải trả', 'OUT', 'FINANCE', '635', 340),
  ('Thu nhập khác', 'IN', 'OTHER', '711', 410),
  ('Chi phí khác (phạt, không có chứng từ…)', 'OUT', 'OTHER', '811', 420),
  ('Trả lương nhân viên', 'OUT', 'NON_PL', '334', 510),
  ('Nộp BHXH / BHYT / BHTN phần trừ lương', 'OUT', 'NON_PL', '3383', 520),
  ('Nộp thuế TNCN', 'OUT', 'NON_PL', '3335', 530),
  ('Nộp thuế TNDN', 'OUT', 'NON_PL', '3334', 540),
  ('Nộp thuế GTGT', 'OUT', 'NON_PL', '33311', 550),
  ('Góp vốn chủ sở hữu', 'IN', 'NON_PL', '4111', 560),
  ('Nhận tiền vay', 'IN', 'NON_PL', '341', 570),
  ('Trả nợ gốc vay', 'OUT', 'NON_PL', '341', 580);

-- ---------- Bút toán quỹ: danh mục, kỳ hạch toán, phân bổ, chứng từ ----------
ALTER TABLE "app"."fin_entry"
  ADD COLUMN "category_id" UUID,
  -- Tháng hạch toán chi phí (YYYY-MM); NULL = tháng của ngày chi
  ADD COLUMN "period_month" TEXT,
  -- Phân bổ đều cho N tháng từ period_month (trả trước tiền thuê, phần mềm năm…)
  ADD COLUMN "allocate_months" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "counterparty" TEXT,
  ADD COLUMN "doc_no" TEXT,
  ADD COLUMN "receipt_url" TEXT,
  ADD CONSTRAINT "fin_entry_category_fk" FOREIGN KEY ("category_id") REFERENCES "app"."fin_category"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "fin_entry_period_month_chk" CHECK ("period_month" IS NULL OR "period_month" ~ '^\d{4}-\d{2}$'),
  ADD CONSTRAINT "fin_entry_allocate_months_chk" CHECK ("allocate_months" BETWEEN 1 AND 60);
CREATE INDEX "fin_entry_category_idx" ON "app"."fin_entry"("category_id");
