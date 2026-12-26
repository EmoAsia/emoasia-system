import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { InfoTip } from "@/components/info-tip";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  crumbs = [],
  actions,
  info,
  bodyTitle,
}: {
  title: React.ReactNode;
  crumbs?: { href: string; label: string }[];
  actions?: React.ReactNode;
  /** Giải thích trang — hiện trong ⓘ cạnh tiêu đề */
  info?: React.ReactNode;
  /** Nội dung trang đã có tiêu đề lớn (tên khách…): điện thoại chỉ hiện nút quay lại, không lặp tên */
  bodyTitle?: boolean;
}) {
  const back = crumbs.at(-1);
  return (
    // Điện thoại: không dính (thanh ngang + đầu trang che mất 1/6 màn)
    <header className={cn("sticky top-12 z-30 flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur max-md:static md:h-14 md:min-h-14 md:flex-nowrap md:py-0 print:static", bodyTitle && !back && "max-md:hidden")}>
      <Breadcrumb className="min-w-0 flex-[1_1_7rem] md:max-w-[45%] md:flex-none">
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
            {back && (
              <Link href={back.href} aria-label={`Về ${back.label}`} className="-ml-1.5 flex h-8 shrink-0 items-center gap-0.5 rounded-md pr-1.5 font-medium text-foreground hover:bg-muted md:hidden">
                <ChevronLeft className="size-4" /> {bodyTitle && back.label}
              </Link>
            )}
            {bodyTitle
              ? <BreadcrumbPage className={cn("truncate font-medium", back && "max-md:hidden")}>{title}</BreadcrumbPage>
              : <h1 className="truncate font-medium text-foreground" aria-current="page">{title}</h1>}
            {info && <InfoTip>{info}</InfoTip>}
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      {/* Tab của trang danh sách (ListTabs tự chuyển lên đây trên màn rộng) */}
      <div data-header-tabs className="hidden min-w-0 flex-1 self-stretch md:flex" />
      {/* Điện thoại: cùng hàng với tiêu đề, không đủ chỗ thì xuống hàng dưới (không đẩy tràn ngang) */}
      {actions && <div className="ml-auto flex flex-wrap items-center justify-end gap-2 md:shrink-0 md:flex-nowrap">{actions}</div>}
    </header>
  );
}

export function PageBody({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-6">{children}</div>;
}
