"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setTagGroup } from "@/app/actions/integrations";
import { TagLabel } from "@/components/chat-tags";
import { NativeSelect } from "@/components/form-field";
import { useRun } from "@/components/use-run";
import { TAG_GROUPS, TAG_GROUP_LABEL, type ChatTag, type TagGroup } from "@/lib/domain/chat-tags";

/** Xếp nhóm cho tag Pancake (theo tên, mọi trang dùng chung) */
export function TagGroupsPanel({ tags }: { tags: ChatTag[] }) {
  const router = useRouter();
  const [pending, start] = useRun();
  if (!tags.length) return <p className="text-sm text-muted-foreground">Chưa tải tag nào từ Pancake.</p>;
  return (
    <ul className="grid gap-x-8 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
      {tags.map((t) => (
        <li key={t.text} className="flex items-center justify-between gap-3">
          <TagLabel t={t} className="h-6 min-w-0 shrink text-xs" />
          <NativeSelect
            aria-label={`Nhóm của tag ${t.text}`} className="h-8 w-36 shrink-0" value={t.group} disabled={pending}
            onChange={(e) => {
              const g = e.target.value as TagGroup;
              start(async () => {
                const r = await setTagGroup(t.text, g);
                if (r.error) return void toast.error(r.error);
                toast.success(`Đã xếp ${t.text} vào ${TAG_GROUP_LABEL[g]}`);
                router.refresh();
              });
            }}
          >
            {TAG_GROUPS.map((g) => <option key={g} value={g}>{TAG_GROUP_LABEL[g]}</option>)}
          </NativeSelect>
        </li>
      ))}
    </ul>
  );
}
