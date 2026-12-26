"use client"

import * as React from "react"
import { CalendarDays } from "lucide-react"
import { dateText, parseDateText } from "@/lib/domain/date-text"
import { cn } from "@/lib/utils"

/**
 * Ô ngày luôn hiện dd/mm/yyyy. Ô ngày gốc của trình duyệt hiện theo ngôn ngữ trình duyệt (Chrome tiếng Anh: 03/11/2027 là 11 tháng 3).
 * Dùng qua <Input type="date">, thuộc tính như cũ: ô gốc vẫn nằm bên dưới giữ giá trị ISO (name, required, min, max, onChange) và mở lịch;
 * người dùng gõ ở ô chữ (11/3, 110327…). Màn cảm ứng: chạm vào ô là mở lịch của máy.
 */
export function DateInput({ className, value, defaultValue, onChange, onBlur, id, placeholder, autoFocus, disabled, readOnly, min, max, "aria-label": label, "aria-invalid": invalid, "aria-describedby": describedBy, ...props }: React.ComponentProps<"input">) {
  const native = React.useRef<HTMLInputElement>(null)
  const [iso, setIso] = React.useState(String(value ?? defaultValue ?? ""))
  const shown = value !== undefined ? String(value ?? "") : iso
  /** Đang gõ dở: hiện đúng chữ người dùng gõ; undefined = hiện ngày đã lưu */
  const [typing, setTyping] = React.useState<string>()
  const bad = typing !== undefined && typing.trim() !== "" && !parseDateText(typing)

  React.useEffect(() => {
    const el = native.current, form = el?.form
    if (!el || !form) return
    const reset = () => setTimeout(() => { setIso(el.value); setTyping(undefined); el.setCustomValidity("") })
    form.addEventListener("reset", reset)
    return () => form.removeEventListener("reset", reset)
  }, [])

  // Đổi ngày ở ô khác (vd. ngày đến kéo ngày về) → bỏ báo lỗi khoảng ngày cũ, không thì form kẹt
  React.useEffect(() => { if (!bad) native.current?.setCustomValidity("") }, [shown, min, max, bad])

  const committing = React.useRef(false)
  /** Ghi vào ô gốc theo cách React nhận được, nên onChange của màn dùng chạy như khi chọn trên lịch */
  const commit = (next: string) => {
    const el = native.current
    if (!el || el.value === next) return
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, next)
    committing.current = true
    el.dispatchEvent(new Event("input", { bubbles: true }))
    committing.current = false
  }
  const range = { min: min ? String(min) : undefined, max: max ? String(max) : undefined }
  const type = (raw: string, adding: boolean) => {
    let t = raw.replace(/\/{2,}/g, "/")
    if (adding && /^\d{2}(\/\d{2})?$/.test(t)) t += "/"
    setTyping(t)
    native.current?.setCustomValidity("")
    if (!t.trim()) commit("")
    else if (/\d{4}$/.test(t) && !/^\d+$/.test(t)) { const d = parseDateText(t, range); if (d) commit(d) }
  }
  const finish = () => {
    if (typing === undefined) return
    const d = typing.trim() ? parseDateText(typing, range) : ""
    if (d === undefined) { commit(""); native.current?.setCustomValidity("Ngày không hợp lệ, nhập dạng 31/12/2027"); return }
    commit(d)
    setTyping(undefined)
  }
  const openPicker = () => { try { native.current?.showPicker() } catch { native.current?.focus() } }
  const locked = disabled || readOnly

  return (
    <span
      data-slot="date-input"
      className={cn(
        "relative flex h-8 w-full min-w-0 items-center rounded-lg border border-input bg-card text-base transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-[input:disabled]:bg-input/50 has-[input:disabled]:opacity-50 md:text-sm",
        readOnly && "bg-muted/60 text-muted-foreground",
        (bad || (invalid && invalid !== "false")) && "border-destructive ring-3 ring-destructive/20",
        className
      )}
    >
      <input
        type="text"
        id={id}
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder ?? "dd/mm/yyyy"}
        aria-label={label}
        aria-describedby={describedBy}
        aria-invalid={bad || invalid}
        autoFocus={autoFocus}
        disabled={disabled}
        readOnly={readOnly}
        value={typing ?? dateText(shown)}
        onFocus={(e) => !readOnly && e.target.select()}
        onChange={(e) => type(e.target.value, (e.nativeEvent as InputEvent).inputType === "insertText")}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish()
          else if (e.key === "ArrowDown" && e.altKey && !locked) { e.preventDefault(); openPicker() }
        }}
        onBlur={(e) => { finish(); onBlur?.(e) }}
        className="h-full w-full min-w-0 flex-1 rounded-lg bg-transparent pl-2.5 tabular-nums outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
      <input
        {...props}
        ref={native}
        type="date"
        tabIndex={-1}
        aria-label={label ? `${label}: lịch` : "Lịch"}
        min={min}
        max={max}
        disabled={disabled}
        readOnly={readOnly}
        {...(value !== undefined ? { value } : { defaultValue })}
        onChange={(e) => { setIso(e.target.value); onChange?.(e) }}
        // Câu báo của trình duyệt theo ngôn ngữ máy ("Value must be…") → câu tiếng Việt
        onInvalid={(e) => {
          const v = e.currentTarget.validity
          if (v.rangeUnderflow) e.currentTarget.setCustomValidity(`Chọn từ ngày ${dateText(String(min))}`)
          else if (v.rangeOverflow) e.currentTarget.setCustomValidity(`Chọn tới ngày ${dateText(String(max))}`)
        }}
        onInput={(e) => { if (!committing.current) { setTyping(undefined); e.currentTarget.setCustomValidity("") } }}
        className={cn("pointer-events-none absolute right-0 bottom-0 h-full w-8 opacity-0", !locked && "pointer-coarse:pointer-events-auto pointer-coarse:inset-0 pointer-coarse:z-20 pointer-coarse:w-full")}
      />
      {!locked && (
        <button type="button" tabIndex={-1} aria-label="Mở lịch" onClick={openPicker} className="relative z-10 flex h-full w-7 shrink-0 cursor-pointer items-center justify-center rounded-r-lg text-muted-foreground hover:text-foreground">
          <CalendarDays className="size-3.5" />
        </button>
      )}
    </span>
  )
}
