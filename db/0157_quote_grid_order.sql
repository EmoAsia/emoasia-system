-- Bảng tính giá (12/2026): thứ tự dòng như sheet tính giá + dịch vụ tính theo cặp khách.
-- quote_sort: thứ tự ở bảng tính giá; trống = không hiện sẵn, gõ tìm mới ra. Là thuộc tính của dịch vụ (mọi lựa chọn cùng số).
-- per_pax: 1 đơn vị giá cho N khách (thuyền 2 khách / chiếc) → số lượng = khách / N làm tròn lên; chép vào quote_line.per_pax khi chọn.
ALTER TABLE "app"."product" ADD COLUMN IF NOT EXISTS "quote_sort" INTEGER;
ALTER TABLE "app"."product" ADD COLUMN IF NOT EXISTS "per_pax" INTEGER;
ALTER TABLE "app"."product" DROP CONSTRAINT IF EXISTS "product_per_pax_chk";
ALTER TABLE "app"."product" ADD CONSTRAINT "product_per_pax_chk" CHECK ("per_pax" IS NULL OR "per_pax" BETWEEN 1 AND 500);

UPDATE "app"."product" p SET "quote_sort" = o.n * 10
FROM unnest(ARRAY[
    'HN-APT', 'HN-APT-IN-NG', 'HN-APT-OUT-NG', 'HN-CITY-FD', 'HN-CITY-HD', 'HN-APT-CITY-FD', 'HN-VILLAGE-HD', 'HN-CITY-VILLAGE',
    'HN-NB-HN-1D', 'HN-HL-HN-1D', 'HN-HL-HN-2D', 'HN-SP-HN-2D', 'HN-SP-HN-3D', 'TRN-HN-NIGHT', 'HN-MEAL', 'JTR-S036',
    'JTR-S037', 'JTR-S038', 'JTR-S029', 'JTR-S039', 'JTR-S023', 'JTR-S025', 'JTR-S026', 'JTR-S035',
    'JTR-S032', 'JTR-S030', 'JTR-S017', 'JTR-S024', 'JTR-S027', 'JTR-S028', 'JTR-S022', 'JTR-S019',
    'JTR-S033', 'JTR-S034', 'JTR-S018', 'JTR-SP-LIMO', 'TRN-HN-SP-SLEEPER', 'SP-CATCAT', 'SP-FANSIPAN', 'SP-TAVAN',
    'SP-THACBAC', 'SP-OQH-GLASS', 'SP-TOWN', 'SP-LAOCAI', 'TRN-HN-BUS-PICKUP', 'JTR-S020', 'JTR-S021', 'DN-APT',
    'DN-APT-HA', 'TRN-HUE-APT', 'DN-CITY-FD', 'DN-BANA', 'DN-MYSON', 'DN-HA-MYSON', 'DN-HUE-DAY', 'DN-HA-HUE-DAY',
    'DN-SONTRA-HA-DN', 'DN-RUNGDUA-HA', 'DN-HA-DN', 'TRN-FEE-CENTRAL', 'DN-MEAL', 'JTR-S010', 'JTR-S009', 'JTR-S006',
    'JTR-S015', 'JTR-S001', 'JTR-S014', 'JTR-S012', 'JTR-S002', 'JTR-S003', 'JTR-S011', 'JTR-S013',
    'JTR-S007', 'JTR-S008', 'JTR-S005', 'JTR-S004', 'JTR-S016', 'SG-APT-IN-NG', 'SG-APT-OUT-NG', 'SG-APT',
    'SG-CITY-FD', 'SG-CITY-HD', 'SG-CUCHI-CITY', 'SG-CUCHI-HD', 'SG-CAODAI-CUCHI', 'SG-CAODAI-BADEN', 'SG-MEKONG-1D', 'SG-MEKONG-2D',
    'SG-MUINE-2D', 'SG-DALAT-2D', 'SG-NHATRANG-3D', 'SG-NT-DL-4D', 'SG-MN-NT-5D', 'TRN-SG-NIGHT', 'SG-MEAL', 'JTR-S061',
    'JTR-S062', 'JTR-S060', 'JTR-S031', 'JTR-S063', 'JTR-S052', 'JTR-S053', 'JTR-S051', 'JTR-S065',
    'JTR-S055', 'JTR-S054', 'JTR-S057', 'JTR-S064', 'JTR-S056', 'JTR-S059', 'JTR-S058', 'PQ-APT-DUONGDONG',
    'PQ-NORTH-DUONGDONG', 'PQ-SOUTH-DUONGDONG', 'JTR-S042', 'JTR-S043', 'JTR-S041', 'JTR-S048', 'JTR-S049', 'JTR-S046',
    'JTR-S044', 'JTR-S045', 'JTR-S047', 'JTR-S050', 'JTR-S040', 'GDE-S003', 'GDE-S002', 'GDE-S001',
    'GDE-S007', 'GDE-S004', 'GDE-S005', 'GDE-S006', 'MEA-S003', 'MEA-S005', 'MEA-S002', 'MEA-S004',
    'MEA-S001', 'TKT-S081', 'TKT-S087', 'TKT-S075', 'TKT-S079', 'TKT-S031', 'TKT-S084', 'TKT-S089',
    'TKT-S082', 'TKT-S085', 'TKT-S080', 'TKT-S086', 'TKT-S088', 'TKT-S078', 'TKT-S076', 'TKT-S041',
    'TKT-S083', 'TKT-S052', 'TKT-S094', 'TKT-S063', 'TKT-S064', 'TKT-S067', 'TKT-S066', 'TKT-S057',
    'TKT-S036', 'TKT-S035', 'TKT-S061', 'TKT-S030', 'TKT-S077', 'TKT-S071', 'TKT-S058', 'TKT-S072',
    'TKT-S070', 'TKT-S032', 'TKT-S028', 'TKT-S004', 'TKT-S018', 'TKT-S010', 'TKT-S008', 'TKT-S022',
    'TKT-S014', 'TKT-S029', 'TKT-S021', 'TKT-S024', 'TKT-S005', 'TKT-S023', 'TKT-S115', 'TKT-S114',
    'TKT-S025', 'TKT-S016', 'TKT-S015', 'TKT-S017', 'TKT-S009', 'TKT-S123', 'TKT-S127', 'TKT-S130',
    'TKT-S128', 'TKT-S125', 'TKT-S133', 'TKT-S132', 'TKT-S124', 'TKT-S121', 'TKT-S110', 'TKT-S101',
    'TKT-S116', 'WAT-S001', 'INS-S001', 'EVS-S001', 'TIP-S001'
  ]) WITH ORDINALITY AS o(code, n)
WHERE p."service_code" = o.code;
