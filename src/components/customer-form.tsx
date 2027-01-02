"use client";

import { useRef, useState } from "react";
import { Link2, UserPlus, UserRound } from "lucide-react";
import { lookupCustomer } from "@/app/actions/requests";
import { CustomerPicker, type CustomerOption, type CustomerPick } from "@/components/customer-picker";
import { Field } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import type { CustomerMatch, CustomerMatchTrip } from "@/lib/data/customers";
import { CUSTOMER_KIND_LABEL, customerHistory, otherPerson } from "@/lib/domain/customer";
import { cn } from "@/lib/utils";

/**
 * Phần khách hàng của form tạo request / booking / lead từ chat — cùng một cách ở cả 3 form:
 * - chọn khách có sẵn → điền theo hồ sơ, ô hồ sơ trống thì giữ thông tin đang có (vd. SĐT vừa lấy từ chat);
 * - rời ô SĐT / email → tra khách trùng, báo là ai và ai đang theo; người dùng chọn dùng hồ sơ đó hay tạo khách mới.
 */
export function useCustomerForm(init: { customer?: CustomerOption; name?: string; phone?: string; email?: string; match?: CustomerMatch } = {}) {
  const c = init.customer;
  const [pick, setPick] = useState<CustomerPick>(c ? { kind: "existing", customer: c } : { kind: "none" });
  const [name, setName] = useState(c?.name ?? init.name ?? "");
  const [phone, setPhone] = useState(c?.phone || init.phone || "");
  const [email, setEmail] = useState(c?.email || init.email || "");
  const [nat, setNat] = useState({ key: 0, value: c?.nationality ?? "" });
  const [match, setMatch] = useState<CustomerMatch | null>(init.match ?? null);
  /** Đã chọn dùng hồ sơ trùng / vẫn tạo mới */
  const [confirmed, setConfirmed] = useState(false);
  /** Tên / SĐT / email trước khi chọn khách có sẵn */
  const before = useRef({ name: init.name ?? "", phone: init.phone ?? "", email: init.email ?? "" });
  const last = useRef(contactKey(init.phone ?? "", init.email ?? ""));

  /** Tra lại khi SĐT / email đổi (rời ô, bấm gợi ý từ chat) */
  const check = async (ph = phone, em = email) => {
    const key = contactKey(ph, em);
    if (key === last.current) return;
    last.current = key;
    setConfirmed(false);
    const m = ph.trim() || em.trim() ? await lookupCustomer(ph, em) : null;
    if (last.current === key) setMatch(m);
  };
  const choose = (v: CustomerPick) => {
    // Bỏ khách đang chọn: ô nào còn đúng như hồ sơ đó thì trả về chữ có trước khi chọn (SĐT của khách trước không dính sang khách sau)
    const old = pick.kind === "existing" ? pick.customer : undefined;
    const back = (cur: string, filled: string | undefined, was: string) => (old && filled && cur === filled ? was : cur);
    const was = { name: back(name, old?.name, before.current.name), phone: back(phone, old?.phone, before.current.phone), email: back(email, old?.email, before.current.email) };
    before.current = was;
    setPick(v);
    setConfirmed(false);
    const now = v.kind === "existing"
      ? { name: v.customer.name, phone: v.customer.phone || was.phone, email: v.customer.email || was.email }
      : { ...was, name: (v.kind === "new" && v.name) || was.name };
    setName(now.name);
    setPhone(now.phone);
    setEmail(now.email);
    if (v.kind === "existing" || old) setNat((n) => ({ key: n.key + 1, value: v.kind === "existing" ? v.customer.nationality : "" }));
    // Khách có sẵn vẫn cần biết ai đang theo
    void check(now.phone, now.email);
  };
  /** Đặt quốc tịch từ ngoài (vd. AI điền từ chat) */
  const setNationality = (value: string) => setNat((n) => ({ key: n.key + 1, value }));
  return { pick, choose, name, setName, phone, setPhone, email, setEmail, nat, setNationality, match, confirmed, setConfirmed, check };
}
export type CustomerForm = ReturnType<typeof useCustomerForm>;

const contactKey = (phone: string, email: string) => `${phone.replace(/\D/g, "")}|${email.trim().toLowerCase()}`;

/** Ô Khách hàng + khung báo trùng SĐT / email */
export function CustomerField({ id, form: f, what, error, className, onLink, linking, compact = false }: {
  id: string;
  form: CustomerForm;
  /** Thứ đang tạo, để viết câu báo */
  what: "request" | "booking";
  error?: string;
  className?: string;
  /** Tạo từ chat: gắn hội thoại vào 1 chuyến có sẵn của khách này */
  onLink?: (t: CustomerMatchTrip) => void;
  linking?: boolean;
  /** Chưa chọn khách thì không hiện ô tìm: form đặt `CustomerPicker trigger` cạnh ô Tên khách */
  compact?: boolean;
}) {
  const hidden = compact && f.pick.kind === "none";
  if (hidden && !f.match && !f.confirmed) return null;
  return (
    <div className={cn("space-y-2", className)}>
      {!hidden && <Field
        label="Khách hàng"
        htmlFor={id}
        error={f.match ? undefined : error}
        className="min-w-0"
        info={`Chọn khách có sẵn: ${what} gắn vào hồ sơ đó, sửa tên / SĐT / email / quốc tịch bên dưới sẽ cập nhật hồ sơ. Không chọn: app tự ghép theo SĐT / email, không thấy thì tạo khách mới.`}
      >
        <CustomerPicker id={id} value={f.pick} onChange={f.choose} newHint={`tạo hồ sơ khách khi lưu ${what}`} />
      </Field>}
      {f.confirmed && <input type="hidden" name="customerConfirmed" value="1" />}
      <MatchNotice f={f} what={what} error={error} onLink={onLink} linking={linking} />
    </div>
  );
}

function MatchNotice({ f, what, error, onLink, linking }: { f: CustomerForm; what: string; error?: string; onLink?: (t: CustomerMatchTrip) => void; linking?: boolean }) {
  const m = f.match;
  // Đã chọn đúng khách này ở ô trên thì chỉ còn cần biết ai đang theo
  const same = f.pick.kind === "existing" && m?.option?.id === f.pick.customer.id;
  if (!m || (f.pick.kind === "existing" && !same)) return null;
  const others = m.trips.filter((t) => t.open && !t.mine);
  if (same && !others.length && !onLink) return null;
  const isNew = f.pick.kind === "new";
  const asks = !same && !f.confirmed && (isNew || otherPerson(f.name, m.name));
  const use = () => {
    if (m.option) f.choose({ kind: "existing", customer: m.option });
    else { f.choose({ kind: "none" }); f.setConfirmed(true); }
  };
  const makeNew = () => { f.choose({ kind: "new" }); f.setConfirmed(true); };
  return (
    <div
      role="status"
      data-invalid={asks && error ? "" : undefined}
      className={cn(
        "space-y-2 rounded-lg border px-3 py-2 text-sm",
        others.length || asks
          ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-500/10 dark:text-amber-100"
          : "border-violet-200 bg-violet-50 text-violet-900 dark:border-violet-900 dark:bg-violet-950/30 dark:text-violet-200",
      )}
    >
      {!same && (
        <p>
          Trùng SĐT / email với <b>{m.name}</b> ({CUSTOMER_KIND_LABEL[m.kind]}, {customerHistory(m)}).{" "}
          {isNew ? f.confirmed && "Sẽ tạo thêm một hồ sơ mới cùng liên hệ." : !asks && `${what === "request" ? "Request" : "Booking"} sẽ vào hồ sơ này.`}
        </p>
      )}
      {m.trips.length > 0 && (
        <ul className="space-y-1">
          {m.trips.map((t) => (
            <li key={t.requestId} className="flex items-center justify-between gap-2 rounded-md bg-background/70 px-2 py-1 text-xs dark:bg-background/20">
              <span className="min-w-0">
                {t.open && !t.mine && (t.sales ? <><b>{t.sales}</b> đang theo · </> : <>Chưa chia sales · </>)}
                {t.open && t.mine && <>Bạn đang theo · </>}
                {t.href ? <a href={t.href} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">{t.label}</a> : t.label}
              </span>
              {onLink && t.linkable && (
                <Button type="button" size="sm" variant="outline" className="h-7 shrink-0" disabled={linking} onClick={() => onLink(t)}><Link2 /> Gắn</Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {others.some((t) => t.sales) && <p className="text-xs">Tạo {what} thì Sales Manager nhận được thông báo.</p>}
      {asks && error && <p className="text-xs font-medium text-destructive">{error}</p>}
      {!same && (
        <div className="flex flex-wrap gap-2">
          {(asks || isNew) && <Button type="button" size="sm" variant={asks ? "default" : "outline"} className="h-7" onClick={use}><UserRound /> Dùng hồ sơ này</Button>}
          {!(isNew && f.confirmed) && <Button type="button" size="sm" variant="outline" className="h-7 bg-card" onClick={makeNew}><UserPlus /> {asks ? "Vẫn tạo khách mới" : "Tạo khách mới"}</Button>}
        </div>
      )}
    </div>
  );
}
