# Database

- `0001_init.sql` … : migration SQL, áp dụng theo thứ tự lên Supabase (Supabase MCP `apply_migration` hoặc SQL editor).
- App kết nối bằng role riêng `emo_app` (chỉ SELECT/INSERT/UPDATE/DELETE trong schema `app`), qua Supabase connection pooler.
  Role và mật khẩu tạo bằng SQL editor, **không** commit vào repo:

  ```sql
  CREATE ROLE emo_app LOGIN PASSWORD '<mật khẩu mạnh>' NOINHERIT;
  GRANT USAGE ON SCHEMA app TO emo_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO emo_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO emo_app;
  ALTER ROLE emo_app SET search_path = app;
  ```

- `DATABASE_URL=postgresql://emo_app.<project-ref>:<mật khẩu>@<pooler-host>:6543/postgres`
- Không có `DATABASE_URL` → app chạy Postgres nhúng (PGlite) trong bộ nhớ với dữ liệu mẫu, dùng cho dev/test local.
