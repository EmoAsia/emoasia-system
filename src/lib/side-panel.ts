export const PANEL_COOKIE = "side_panel";
/** auto = chưa chọn: từ 1720px mở, hẹp hơn thì đóng */
export type PanelPref = "auto" | "open" | "closed";
export const parsePanelPref = (v?: string): PanelPref => (v === "open" || v === "closed" ? v : "auto");
