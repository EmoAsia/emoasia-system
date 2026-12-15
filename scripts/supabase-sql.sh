#!/usr/bin/env bash
# Chạy SQL lên Supabase qua Management API, đọc thẳng từ file —
# nội dung SQL không đi qua model (tránh tốn token với file lớn).
#
# Dùng:
#   scripts/supabase-sql.sh <file.sql>        # chạy cả file
#   scripts/supabase-sql.sh -c "select 1"     # chạy một câu
#   scripts/supabase-sql.sh -r -c "select…"   # chỉ đọc (read_only)
#
# Cần:
#   - SUPABASE_PROJECT_REF: mã project (đặt trong biến môi trường, KHÔNG commit).
#   - Token Supabase (Personal Access Token) lưu ở network secret của môi trường
#     cho host api.supabase.com — proxy tự chèn header Authorization.
#     Chạy ngoài môi trường cloud thì đặt SUPABASE_ACCESS_TOKEN.
#
# Kết quả: JSON in ra stdout (cắt bớt nếu dài, xem SUPABASE_SQL_MAX_OUT).
set -euo pipefail

read_only=false
sql_file=""; sql_tmp=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -r|--read-only) read_only=true; shift ;;
    -c) sql_tmp="$(mktemp)"; printf '%s' "$2" > "$sql_tmp"; sql_file="$sql_tmp"; shift 2 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *)
      [[ -f "$1" ]] || { echo "Không thấy file: $1" >&2; exit 2; }
      sql_file="$1"; shift ;;
  esac
done

[[ -n "$sql_file" && -s "$sql_file" ]] || { echo "Thiếu SQL (file hoặc -c)" >&2; exit 2; }
ref="${SUPABASE_PROJECT_REF:-}"
[[ -n "$ref" ]] || { echo "Thiếu SUPABASE_PROJECT_REF" >&2; exit 2; }

token="${SUPABASE_ACCESS_TOKEN:-proxy-injected}"
max_out="${SUPABASE_SQL_MAX_OUT:-4000}"

body_file="$(mktemp)"; out_file="$(mktemp)"
trap 'rm -f "$body_file" "$out_file" ${sql_tmp:+"$sql_tmp"}' EXIT
# --rawfile: SQL đọc từ file, không qua tham số dòng lệnh (giới hạn ~128 KB / tham số)
jq -n --rawfile q "$sql_file" --argjson ro "$read_only" '{query: $q, read_only: $ro}' > "$body_file"

echo "→ $(wc -c < "$body_file") bytes, read_only=$read_only" >&2
code=$(curl -sS -o "$out_file" -w '%{http_code}' \
  -X POST "https://api.supabase.com/v1/projects/${ref}/database/query" \
  -H "Authorization: Bearer ${token}" \
  -H "Content-Type: application/json" \
  --data-binary @"$body_file")

echo "← HTTP $code, $(wc -c < "$out_file") bytes" >&2
head -c "$max_out" "$out_file"; echo
[[ "$code" =~ ^2 ]]
