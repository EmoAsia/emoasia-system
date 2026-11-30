import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function StatCard({
  label,
  value,
  hint,
  tone,
  children,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "warn" | "bad" | "good";
  children?: React.ReactNode;
}) {
  return (
    <Card className="gap-2 py-4">
      <CardHeader className="px-4">
        <CardDescription>{label}</CardDescription>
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
