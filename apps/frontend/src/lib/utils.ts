import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { API_URL } from "./config";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatPercent(value: number) {
  return `${Math.round(value)}%`;
}

export function resolveMediaUrl(sourceUrl: string) {
  if (sourceUrl.startsWith("http")) {
    return sourceUrl;
  }

  return `${API_URL}${sourceUrl}`;
}
