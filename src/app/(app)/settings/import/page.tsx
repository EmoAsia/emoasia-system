import { redirect } from "next/navigation";

/** Địa chỉ cũ → Quản trị › Import dữ liệu */
export default function OldImportPage() {
  redirect("/admin/import");
}
