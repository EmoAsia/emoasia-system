import { cn } from "@/lib/utils";

/** Nút chọn nhanh trong form (bật / tắt) */
export function Chip({ on, onClick, children, tone }: { on?: boolean; onClick: () => void; children: React.ReactNode; tone?: "good" | "bad" }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs transition-colors",
        on
          ? tone === "good"
            ? "border-emerald-600 bg-emerald-600 text-white"
            : tone === "bad"
              ? "border-rose-600 bg-rose-600 text-white"
              : "border-primary bg-primary text-primary-foreground"
          : "bg-card hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}
