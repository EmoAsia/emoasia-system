"use client";

import { useState } from "react";
import { Check, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Nút nhỏ chép link (đường dẫn tương đối → thêm tên miền hiện tại) */
export function CopyLinkButton({ path, label }: { path: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8"
      title={label}
      aria-label={label}
      onClick={async () => {
        await navigator.clipboard?.writeText(`${window.location.origin}${path}`).catch(() => undefined);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check /> : <Link2 />}
    </Button>
  );
}
