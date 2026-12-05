"use client";

import { useTransition } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { createTour } from "@/app/actions/tours";
import { Button } from "@/components/ui/button";

export function CreateTourButton() {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await createTour();
          if (r?.error) toast.error(r.error);
        })
      }
    >
      <Plus /> {pending ? "Đang tạo…" : "Tạo tour"}
    </Button>
  );
}
