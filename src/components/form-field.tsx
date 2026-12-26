import { Label } from "@/components/ui/label";
import { InfoTip } from "@/components/info-tip";
import { cn } from "@/lib/utils";

export function Field({
  label,
  htmlFor,
  error,
  hint,
  info,
  className,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: React.ReactNode;
  /** Giải thích — hiện trong ⓘ cạnh nhãn (thay cho dòng gợi ý dài dưới ô) */
  info?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("space-y-1.5", className)} data-invalid={error ? "" : undefined}>
      {/* Hàng nhãn cao bằng nhau dù có ⓘ hay không: các ô cạnh nhau thẳng hàng */}
      <div className="flex min-h-5 items-center"><Label htmlFor={htmlFor}>{label}</Label>{info && <InfoTip>{info}</InfoTip>}</div>
      {children}
      {error ? <p className="text-xs text-destructive">{error}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** Select HTML gốc có style giống shadcn Input — gọn cho form gửi bằng FormData */
export function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
