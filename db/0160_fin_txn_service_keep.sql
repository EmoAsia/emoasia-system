-- Xoá dịch vụ ở phiếu điều tour không được kéo theo giao dịch tiền đã chi (trước đây ON DELETE CASCADE: xoá dịch vụ
-- là tiền "quay lại" quỹ, không còn dấu vết). NO ACTION: chặn khi còn giao dịch trỏ tới; xoá cả booking vẫn được
-- vì giao dịch của booking xoá cùng câu lệnh.
ALTER TABLE "app"."fin_txn" DROP CONSTRAINT "fin_txn_service_fk";
ALTER TABLE "app"."fin_txn" ADD CONSTRAINT "fin_txn_service_fk" FOREIGN KEY ("ops_service_id") REFERENCES "app"."ops_service"("id") ON DELETE NO ACTION;
