import { waDigits } from "@/lib/domain/message";

/** Phone / email bấm được: gọi, WhatsApp, gửi email */
export function Contact({ kind, value }: { kind: "phone" | "email"; value?: string | null }) {
  if (!value) return <>—</>;
  if (kind === "email") return <a href={`mailto:${value}`} className="break-all hover:underline">{value}</a>;
  const digits = waDigits(value);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <a href={`tel:${value.replace(/[^\d+]/g, "")}`} className="hover:underline">{value}</a>
      {digits.length >= 8 && <a href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">WhatsApp</a>}
    </span>
  );
}
