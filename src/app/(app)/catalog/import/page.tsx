import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { canManageCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { CatalogImportClient } from "./import-client";

export const metadata = { title: "Import danh mục NCC" };
export const maxDuration = 60;

export default async function CatalogImportPage() {
  const user = await requireUser();
  if (!canManageCatalog(user)) notFound();
  return (
    <>
      <PageHeader title="Import danh mục NCC" crumbs={[{ href: "/catalog", label: "Danh mục & giá" }]} />
      <PageBody>
        <CatalogImportClient />
      </PageBody>
    </>
  );
}
