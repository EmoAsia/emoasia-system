import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Thẻ (Card) bên trong thành mục phẳng: bỏ viền / nền, chỉ còn đường kẻ trên — bố cục theo mockup */
export const FLAT_CARDS =
  "[&_[data-slot=card]]:rounded-none [&_[data-slot=card]]:border-0 [&_[data-slot=card]]:border-t [&_[data-slot=card]]:ring-0 [&_[data-slot=card]]:shadow-none [&_[data-slot=card]]:bg-transparent [&_[data-slot=card]]:pt-5 [&_[data-slot=card]]:pb-0 [&_[data-slot=card]]:[--card-spacing:0px]";
