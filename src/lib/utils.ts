import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';
import { language, t } from '@/lib/i18n';

// The sizes of globals.css. Unnamed here, they count as text colours, and a real colour after them removes them.
const twMerge = extendTailwindMerge<'content-size'>({
  extend: { classGroups: { 'content-size': ['text-content', 'text-content-code'] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** The item after the one at this place or before it, round the ends. From nowhere (-1), the first or the last one. */
export const nextOf = <T>(items: T[], at: number, step: 1 | -1): T | undefined =>
  items[at < 0 && step < 0 ? items.length - 1 : (at + step + items.length) % items.length];

export function timeAgo(ms: number | null | undefined): string {
  if (!ms) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return t('just now');
  const m = Math.round(s / 60);
  if (m < 60) return t('{m} min ago', { m });
  const h = Math.round(m / 60);
  if (h < 24) return t('{h} h ago', { h });
  const d = Math.round(h / 24);
  return d === 1 ? t('yesterday') : t('{d} days ago', { d });
}

/** "4m", "5h" or "2d". */
export function timeShort(ms: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (minutes < 1) return t('now');
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

export function clockTime(ms: number | null | undefined): string {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString(language() === 'vi' ? 'vi-VN' : 'en-US', { hour: 'numeric', minute: '2-digit' });
}
