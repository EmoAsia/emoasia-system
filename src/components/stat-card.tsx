import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import Link from "next/link";
import { cn } from "@/lib/utils";

export function StatCard({
  label,
  value,
  hint,
  info,
  tone,
  children,
  href,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  /** Giải thích cách tính — hiện trong ⓘ cạnh nhãn */
  info?: React.ReactNode;
  tone?: "warn" | "bad" | "good";
  children?: React.ReactNode;
  /** Cả thẻ bấm được (link phủ thẻ; ⓘ vẫn bấm riêng) */
  href?: string;
}) {
  return (
    <Card className={cn("gap-1 py-3 shadow-none", href && "relative transition-colors hover:bg-muted/40")}>
      <CardHeader className="px-4">
        <CardDescription>
          {href ? <Link href={href} className="after:absolute after:inset-0 after:rounded-xl">{label}</Link> : label}
          {info && <span className="relative z-10"><InfoTip>{info}</InfoTip></span>}
        </CardDescription>
        <CardTitle
          className={cn(
            "text-xl font-semibold tracking-tight tabular-nums",
            tone === "warn" && "text-amber-600",
            tone === "bad" && "text-rose-600",
            tone === "good" && "text-emerald-600",
          )}
        >
          {value}
        </CardTitle>
      </CardHeader>
      {(hint || children) && (
        <CardContent className="space-y-2 px-4 text-xs text-muted-foreground">
          {children}
          {hint && <div>{hint}</div>}
        </CardContent>
      )}
    </Card>
  );
}
