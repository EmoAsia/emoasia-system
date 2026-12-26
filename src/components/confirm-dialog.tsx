"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

interface Ask {
  title: string;
  body?: string;
  ok: string;
  /** Hỏi một dòng chữ (tên bộ lọc…): giá trị điền sẵn */
  value?: string;
  done: (answer: string | null) => void;
}
let show: ((a: Ask) => void) | undefined;

/**
 * Thay `confirm()` của trình duyệt bằng hộp thoại cùng kiểu với app. Chữ tới dấu hỏi đầu tiên là tiêu đề, phần sau là hậu quả;
 * `ok` = động từ trên nút đồng ý ("Xoá", "Huỷ invoice"), không ghi "OK".
 */
export function confirmDialog(text: string, ok: string): Promise<boolean> {
  const [, title, body] = text.match(/^([^?]*\?)\s*([\s\S]*)$/) ?? [, text, ""];
  if (!show) return Promise.resolve(window.confirm(text));
  return new Promise((done) => show!({ title: title!, body, ok, done: (x) => done(x !== null) }));
}

/** Thay `prompt()`: trả chữ đã nhập (bỏ khoảng trắng hai đầu), null khi bỏ qua */
export function promptDialog(title: string, ok: string, value = ""): Promise<string | null> {
  if (!show) return Promise.resolve(window.prompt(title, value)?.trim() || null);
  return new Promise((done) => show!({ title, ok, value, done: (x) => done(x?.trim() || null) }));
}

/** Đặt một lần ở khung app */
export function ConfirmHost() {
  const [cur, setCur] = useState<Ask | null>(null);
  // Giữ nội dung trong lúc hộp thoại mờ dần
  const last = useRef<Ask | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { show = (a) => { last.current = a; setCur(a); }; return () => { show = undefined; }; }, []);
  const answer = (x: string | null) => { cur?.done(x); setCur(null); };
  const a = cur ?? last.current, text = a?.value !== undefined;
  return (
    <Dialog open={!!cur} onOpenChange={(o) => !o && answer(null)}>
      <DialogContent role={text ? "dialog" : "alertdialog"} className="sm:max-w-md">
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); answer(input.current?.value ?? ""); }}>
          <DialogHeader>
            <DialogTitle className="pr-6 leading-snug">{a?.title}</DialogTitle>
            <DialogDescription className={a?.body ? "whitespace-pre-line text-foreground" : "sr-only"}>{a?.body || a?.title}</DialogDescription>
          </DialogHeader>
          {text && <Input ref={input} aria-label={a?.title} defaultValue={a?.value} autoFocus />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => answer(null)}>Không</Button>
            <Button type="submit" variant={/^(Xoá|Huỷ|Thu hồi|Gỡ|Tắt)/.test(a?.ok ?? "") ? "destructive" : "default"}>{a?.ok}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
