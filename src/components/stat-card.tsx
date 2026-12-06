import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import { cn } from "@/lib/utils";

export function StatCard({
  label,
  value,
  hint,
  info,
  tone,
  children,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  /** Giải thích cách tính — hiện trong ⓘ cạnh nhãn */
  info?: React.ReactNode;
  tone?: "warn" | "bad" | "good";
  children?: React.ReactNode;
}) {
  return (
    <Card className="gap-2 py-4">
      <CardHeader className="px-4">
        <CardDescription>{label}{info && <InfoTip>{info}</InfoTip>}</CardDescription>
        <CardTitle
          className={cn(
            "text-2xl font-semibold tabular-nums",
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
