"use client";

import { useTransition } from "react";
import { Calculator } from "lucide-react";
import { toast } from "sonner";
import { createQuote } from "@/app/actions/quotes";
import { Button } from "@/components/ui/button";

export function NewQuoteButton({ requestId, label, variant = "default" }: { requestId: string; label: string; variant?: "default" | "outline" }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant={variant}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await createQuote(requestId);
          if (r?.error) toast.error(r.error);
        })
      }
    >
      <Calculator /> {pending ? "Đang tạo…" : label}
    </Button>
  );
}
