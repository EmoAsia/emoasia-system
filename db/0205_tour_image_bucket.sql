-- Kho ảnh chương trình tour (docs/IMAGES.md): bucket công khai, chỉ chứa ảnh gửi khách trong chương trình.
-- Không tạo policy cho storage.objects: RLS chặn anon / authenticated liệt kê, ghi, xoá — chỉ server (SUPABASE_SECRET_KEY) ghi được.
-- Cộng thêm, chạy lại nhiều lần được. Local / test (PGlite) không có schema storage thì bỏ qua.
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN RETURN; END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('tour-images', 'tour-images', true, 5242880, ARRAY['image/jpeg'])
  ON CONFLICT (id) DO NOTHING;
END
$$;
