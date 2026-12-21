/** Mở invoice trong ngăn của giao diện mới (InvoiceSheetHost nghe sự kiện này) */
export function openInvoiceSheet(bookingId: string, invId: string) {
  window.dispatchEvent(new CustomEvent("emo:open-invoice", { detail: { bookingId, invId } }));
}
