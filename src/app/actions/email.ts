"use server";

import { revalidatePath } from "next/cache";
import { db, getBooking } from "@/lib/data/repo";
import { recordInvoicesInMessage } from "@/lib/data/invoice-doc";
import { recordMessage } from "@/lib/data/message-log";
import { insertRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { tripTarget } from "@/lib/data/trip-target";
import { todayISO } from "@/lib/domain/dates";
import { unfilledVars } from "@/lib/domain/message";
import { MAX_RECIPIENTS, emailFooter, parseEmailList, withFooter } from "@/lib/domain/email";
import { clientName } from "@/lib/domain/user-name";
import type { DocMode } from "@/lib/domain/invoice";
import type { User } from "@/lib/domain/types";
import { canSendFrom, emailConfig } from "@/lib/email/config";
import { deliverEmail, type EmailStatus } from "@/lib/email/send";
import { emailSendEnabled } from "@/lib/features";
import { canOperateBooking, canMessageCustomer, isAdmin } from "@/lib/rbac";
import { impersonation, requireUser } from "@/lib/session";

/** Gửi email từ app (docs/EMAIL.md): tin khách / báo giá / invoice, yêu cầu đặt dịch vụ NCC, thư thử. */

/** Số thư tối đa 1 người gửi trong 24 giờ (chống gửi nhầm hàng loạt) */
const DAILY_LIMIT = 200;

type Result = { ok?: boolean; error?: string; status?: EmailStatus; /** Thư đã đi nhưng có điều cần biết */ notice?: string };

interface Draft {
  to: string;
  cc?: string;
  subject: string;
  body: string;
}

/** Kiểm tra chung: cờ bật, không đăng nhập thay, địa chỉ gửi được, người nhận hợp lệ, chưa quá giới hạn ngày */
async function prepare(user: User, input: Draft): Promise<{ error: string } | { to: string[]; cc: string[]; subject: string; body: string; footer: string }> {
  const d = await db();
  if (!emailSendEnabled(d.settings)) return { error: "Gửi email từ app đang tắt (Quản trị › Tính năng)" };
  if (await impersonation()) return { error: "Không gửi email khi đang đăng nhập thay người dùng" };
  const cfg = emailConfig();
  if (!canSendFrom(user.email, cfg)) return { error: `${user.email} không phải địa chỉ Gmail công ty — dùng ứng dụng email trên máy` };
  const to = parseEmailList(input.to);
  const cc = parseEmailList(input.cc);
  const bad = [...to.bad, ...cc.bad];
  if (bad.length) return { error: `Địa chỉ không hợp lệ: ${bad.join(", ")}` };
  if (to.ok.length === 0) return { error: "Nhập người nhận" };
  if (to.ok.length > MAX_RECIPIENTS || cc.ok.length > MAX_RECIPIENTS) return { error: `Tối đa ${MAX_RECIPIENTS} địa chỉ mỗi ô` };
  const subject = input.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 300);
  const body = input.body.trim().slice(0, 20_000);
  if (!subject) return { error: "Nhập tiêu đề" };
  if (!body) return { error: "Nội dung trống" };
  const [{ n }] = await (await sql()).query<{ n: number }>(
    `SELECT count(*)::int AS n FROM app.email_log WHERE user_id = $1 AND kind <> 'NOTICE' AND status <> 'FAILED' AND created_at > now() - interval '1 day'`,
    [user.id],
  );
  if (n >= DAILY_LIMIT) return { error: `Đã gửi ${n} email trong 24 giờ qua — quá giới hạn ${DAILY_LIMIT}` };
  return { to: to.ok, cc: cc.ok.filter((x) => !to.ok.includes(x)), subject, body, footer: emailFooter(user, d.settings) };
}

/** Ghi nhật ký sau khi gửi. Thư đã đi mà ghi lỗi thì không được báo "lỗi gửi" — người dùng sẽ gửi lần hai */
async function logSent(status: EmailStatus, write: (q: Query) => Promise<void>): Promise<Pick<Result, "notice">> {
  try {
    await (await sql()).tx(write);
    return {};
  } catch (e) {
    console.error(`[email] ghi nhật ký lỗi (status=${status}): ${e instanceof Error ? e.message : String(e)}`);
    return status === "FAILED" ? {} : { notice: "Thư đã gửi nhưng chưa ghi được vào Activity log — không cần gửi lại" };
  }
}

const recipients = (to: string[], cc: string[]) => [to.join(", "), cc.length ? `CC ${cc.join(", ")}` : ""].filter(Boolean).join(" · ");

/** Gửi email cho khách từ request / booking (tin mẫu, báo giá, invoice). Gửi xong ghi vào Hoạt động. */
export async function sendTripEmail(input: Draft & { requestId?: string; bookingId?: string; templateId?: string; docMode?: DocMode }): Promise<Result> {
  const user = await requireUser();
  const t = await tripTarget(input);
  if ("error" in t) return t;
  const { r, b } = t;
  if (!canMessageCustomer(user) || !t.canOpen(user)) return { error: "Bạn không có quyền" };
  const sender = { ...user, name: clientName(user) };
  const p = await prepare(sender, input);
  if ("error" in p) return { error: p.error };
  const blank = unfilledVars(`${p.subject}\n${p.body}`);
  if (blank.length) return { error: `Tin còn chỗ trống: ${blank.join(", ")}` };
  const text = withFooter(p.body, p.footer);
  const res = await deliverEmail({ from: { name: sender.name, email: user.email }, to: p.to, cc: p.cc, subject: p.subject, text });
  const tpl = input.templateId ? (await db()).messageTemplates.find((x) => x.id === input.templateId) : undefined;
  const log = await logSent(res.status, async (q) => {
    const messageLogId =
      res.status === "FAILED"
        ? undefined
        : await recordMessage(q, user, r, b, { templateId: tpl?.id, channel: "EMAIL", body: `${p.subject}\n\n${text}`, emailStatus: res.status, emailTo: recipients(p.to, p.cc) });
    await insertRow(q, "email_log", {
      userId: user.id, kind: "CUSTOMER", requestId: r?.id, bookingId: b?.id, messageLogId, fromEmail: user.email,
      toEmails: JSON.stringify(p.to), ccEmails: JSON.stringify(p.cc), subject: p.subject, body: text, status: res.status, providerId: res.providerId, error: res.error,
    });
  });
  if (b && res.status !== "FAILED") await recordInvoicesInMessage(user, b, text, input.docMode);
  revalidatePath("/", "layout");
  if (res.status === "FAILED") return { error: res.error ?? "Gửi email lỗi", status: res.status };
  return { ok: true, status: res.status, ...log };
}

/** Gửi email yêu cầu đặt dịch vụ cho NCC (sau khi tạo yêu cầu + link xác nhận). Ghi vào nhật ký điều hành. */
export async function sendSupplierEmail(input: Draft & { bookingId: string; supplierRequestId: string }): Promise<Result> {
  const user = await requireUser();
  const b = await getBooking(input.bookingId);
  if (!b) return { error: "Không tìm thấy booking" };
  if (!canOperateBooking(user, b)) return { error: "Chỉ điều hành phụ trách được làm việc này" };
  const req = (await db()).supplierRequests.find((x) => x.id === input.supplierRequestId && x.bookingId === b.id);
  if (!req) return { error: "Không tìm thấy yêu cầu đặt dịch vụ" };
  const p = await prepare(user, input);
  if ("error" in p) return { error: p.error };
  const text = withFooter(p.body, p.footer);
  const res = await deliverEmail({ from: { name: user.name, email: user.email }, to: p.to, cc: p.cc, subject: p.subject, text });
  const log = await logSent(res.status, async (q) => {
    await insertRow(q, "email_log", {
      userId: user.id, kind: "SUPPLIER", bookingId: b.id, supplierRequestId: req.id, fromEmail: user.email,
      toEmails: JSON.stringify(p.to), ccEmails: JSON.stringify(p.cc), subject: p.subject, body: text, status: res.status, providerId: res.providerId, error: res.error,
    });
    if (res.status !== "FAILED") {
      const mode = res.status === "LOGGED" ? " (chế độ thử — không gửi)" : "";
      await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: `Email yêu cầu đặt dịch vụ cho ${req.supplierName} tới ${recipients(p.to, p.cc)}${mode}`, byId: user.id });
    }
  });
  revalidatePath("/", "layout");
  if (res.status === "FAILED") return { error: res.error ?? "Gửi email lỗi", status: res.status };
  return { ok: true, status: res.status, ...log };
}

/** Quản trị › Tích hợp: gửi thư thử cho chính mình */
export async function sendTestEmail(): Promise<Result> {
  const user = await requireUser();
  if (!isAdmin(user)) return { error: "Bạn không có quyền" };
  if (await impersonation()) return { error: "Không gửi email khi đang đăng nhập thay người dùng" };
  const cfg = emailConfig();
  if (!canSendFrom(user.email, cfg)) return { error: `${user.email} không thuộc tên miền ${cfg.domains.join(", ")}` };
  const subject = "EmoAsia — thư thử gửi từ app";
  const text = withFooter(`Thư thử gửi từ app lúc ${new Date().toISOString()}.\nNếu bạn nhận được thư này, gửi email qua Gmail Workspace đã hoạt động.`, emailFooter(user, (await db()).settings));
  const res = await deliverEmail({ from: { name: user.name, email: user.email }, to: [user.email], subject, text });
  await insertRow((await sql()).query, "email_log", {
    userId: user.id, kind: "TEST", fromEmail: user.email, toEmails: JSON.stringify([user.email]), subject, body: text, status: res.status, providerId: res.providerId, error: res.error,
  });
  revalidatePath("/admin/integrations");
  if (res.status === "FAILED") return { error: res.error ?? "Gửi email lỗi", status: res.status };
  return { ok: true, status: res.status };
}
