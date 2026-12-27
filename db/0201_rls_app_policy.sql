-- Bảng bật RLS mà không có policy thì role của app (emo_app, không BYPASSRLS) đọc ra rỗng và không ghi được.
-- Với app.data_change (db/0165) hậu quả lan ra mọi bảng có trigger: lệnh ghi nào cũng bị từ chối.
-- Giữ RLS bật (role khác vẫn bị chặn), thêm policy cho emo_app. Cộng thêm, chạy lại nhiều lần được.
-- Migration sau bật RLS cho bảng mới thì phải tạo policy cùng lúc (tests/rls-db.test.ts kiểm).
DO $$
DECLARE t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'emo_app') THEN RETURN; END IF; -- local / test (PGlite)
  FOR t IN SELECT c.relname FROM pg_class c
            WHERE c.relnamespace = 'app'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity
              AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) LOOP
    EXECUTE format('CREATE POLICY emo_app_all ON app.%I TO emo_app USING (true) WITH CHECK (true)', t);
  END LOOP;
END
$$;
