"use client";

import { useCallback, useTransition } from "react";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { toast } from "sonner";
import { SESSION_EXPIRED } from "@/lib/auth/expired";

/**
 * Lỗi khi gọi server action (rớt mạng, hết phiên, app vừa cập nhật, server hỏng). Không bắt thì React thay cả trang bằng trang lỗi
 * và mất chữ đang gõ → mọi chỗ gọi action đi qua `useRun()` (nút bấm) hoặc `guard()` (form có state).
 */
const digestOf = (e: unknown) => (typeof (e as { digest?: unknown } | null)?.digest === "string" ? (e as { digest: string }).digest : undefined);
/** redirect() / notFound() của Next cũng là lỗi ném ra: để đi tiếp */
const isNextControl = (e: unknown) => !!digestOf(e)?.startsWith("NEXT_");
const isSessionExpired = (e: unknown) => digestOf(e) === SESSION_EXPIRED || (e as Error | null)?.message === SESSION_EXPIRED;

/** Lỗi không tự hết khi thử lại: phải đăng nhập lại / tải lại trang */
export const needsUser = (e: unknown): "login" | "reload" | undefined => (isSessionExpired(e) ? "login" : unstable_isUnrecognizedActionError(e) ? "reload" : undefined);

export function actionErrorText(e: unknown): string {
  if (isSessionExpired(e)) return "Hết phiên đăng nhập, chưa lưu. Đăng nhập lại ở tab mới rồi quay lại đây bấm lần nữa";
  if (unstable_isUnrecognizedActionError(e)) return "App vừa cập nhật, chưa lưu. Tải lại trang rồi làm lại";
  const d = digestOf(e);
  if (d) return `Hệ thống gặp lỗi (mã ${d}). Kiểm tra đã lưu chưa trước khi thử lại`;
  return "Mất kết nối, chưa chắc đã lưu. Kiểm tra mạng rồi thử lại";
}

/** Báo lỗi góc màn hình, kèm nút đăng nhập lại / tải lại trang khi đó là việc phải làm */
export function toastActionError(e: unknown) {
  console.error(e);
  toast.error(actionErrorText(e), {
    id: "action-error",
    duration: 10_000,
    action: isSessionExpired(e)
      ? { label: "Đăng nhập", onClick: () => window.open("/login", "_blank") }
      : unstable_isUnrecognizedActionError(e) ? { label: "Tải lại", onClick: () => window.location.reload() } : undefined,
  });
}

/** Như useTransition, nhưng lỗi khi gọi action hiện thành thông báo thay vì làm văng cả trang */
export function useRun(): [boolean, (fn: () => unknown) => void] {
  const [pending, start] = useTransition();
  const run = useCallback((fn: () => unknown) => start(() => {
    const r = fn();
    if (r instanceof Promise) return r.then(() => undefined, (e) => { if (isNextControl(e)) throw e; toastActionError(e); });
  }), []);
  return [pending, run];
}

/** Bọc action của useActionState: lỗi thành `{ error }` hiện ngay trong form, chữ đã nhập còn nguyên */
export const guard = <S extends { error?: string }, A extends unknown[]>(action: (...a: A) => Promise<S>) => async (...a: A): Promise<S> => {
  try {
    return await action(...a);
  } catch (e) {
    if (isNextControl(e)) throw e;
    if (isSessionExpired(e) || unstable_isUnrecognizedActionError(e)) toastActionError(e);
    return { error: actionErrorText(e) } as S;
  }
};
