"use server";

import { revalidatePath } from "next/cache";
import { markAllRead } from "@/lib/data/notifications";
import { requireUser } from "@/lib/session";

export async function markAllNotificationsRead() {
  const user = await requireUser();
  await markAllRead(user.id);
  revalidatePath("/", "layout");
}
