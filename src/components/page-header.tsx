import Link from "next/link";
import { Fragment } from "react";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { SidebarToggle } from "@/components/shell-context";
import { InfoTip } from "@/components/info-tip";
import { NotificationBell } from "@/components/notification-bell";

export function PageHeader({
  title,
  crumbs = [],
  actions,
  info,
}: {
  title: React.ReactNode;
  crumbs?: { href: string; label: string }[];
  actions?: React.ReactNode;
  /** Giải thích trang — hiện trong ⓘ cạnh tiêu đề */
  info?: React.ReactNode;
}) {
  return (
    <header className="sticky top-0 z-30 in-data-[shell=b4]:top-12 flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur md:h-14 md:flex-nowrap md:py-0">
      <SidebarToggle />
      <Breadcrumb className="min-w-0 flex-1 md:max-w-[45%] md:flex-none">
        <BreadcrumbList className="flex-nowrap">
          {crumbs.map((c) => (
            <Fragment key={c.href}>
              <BreadcrumbItem className="hidden md:block">
                <BreadcrumbLink asChild>
                  <Link href={c.href}>{c.label}</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="hidden md:block" />
            </Fragment>
          ))}
          <BreadcrumbItem className="min-w-0">
            <BreadcrumbPage className="truncate font-medium">{title}</BreadcrumbPage>
            {info && <InfoTip>{info}</InfoTip>}
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      {/* Tab của trang danh sách (ListTabs tự chuyển lên đây trên màn rộng) */}
      <div data-header-tabs className="hidden min-w-0 flex-1 self-stretch md:flex" />
      {/* Điện thoại: nút thao tác xuống hàng riêng, tự xuống dòng (không đẩy tràn ngang) */}
      {/* Chuông thông báo: góc phải hàng đầu (điện thoại: cạnh tiêu đề; màn rộng: sau nút thao tác) */}
      <NotificationBell className="md:order-last" />
      {actions && <div className="flex w-full flex-wrap items-center justify-end gap-2 md:w-auto md:shrink-0 md:flex-nowrap">{actions}</div>}
    </header>
  );
}

export function PageBody({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-6">{children}</div>;
}
