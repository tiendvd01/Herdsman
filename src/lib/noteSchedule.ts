// When a note comes back for review: FSRS-6 with its default weights, which picks the day on which the user still
// knows the answer with a chance of 90 %. https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm
import type { Note } from './api';
import { language } from './i18n';

const W = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483,
  0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];

/** How the user knew the answer. */
export const GRADES = [{ grade: 1, label: 'Forgot' }, { grade: 2, label: 'Hard' }, { grade: 3, label: 'Good' }, { grade: 4, label: 'Easy' }] as const;
export type Grade = (typeof GRADES)[number]['grade'];

/** `stability`: the days until the chance to know it falls to 90 %. `difficulty`: from 1 to 10. */
export interface Memory {
  stability: number;
  difficulty: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const firstDifficulty = (grade: Grade) => W[4] - Math.exp(W[5] * (grade - 1)) + 1;

/** The memory after a review that came `days` after the last one. */
export function remember(memory: Memory | null, days: number, grade: Grade): Memory {
  if (!memory) return { stability: W[grade - 1], difficulty: clamp(firstDifficulty(grade), 1, 10) };
  const { stability: s, difficulty: d } = memory;
  const easier = d - W[6] * (grade - 3) * (10 - d) / 9;
  const difficulty = clamp(W[7] * firstDifficulty(4) + (1 - W[7]) * easier, 1, 10);
  /** The chance that the user still knew it. */
  const known = (1 + (0.9 ** (-1 / W[20]) - 1) * days / s) ** -W[20];
  const sameDay = Math.exp(W[17] * (grade - 3 + W[18])) * s ** -W[19];
  const stability = days < 1 ? s * (grade > 1 ? Math.max(1, sameDay) : sameDay)
    : grade === 1 ? Math.min(s / Math.exp(W[17] * W[18]), W[11] * d ** -W[12] * ((s + 1) ** W[13] - 1) * Math.exp(W[14] * (1 - known)))
    : s * (1 + Math.exp(W[8]) * (11 - d) * s ** -W[9] * (Math.exp(W[10] * (1 - known)) - 1) * (grade === 2 ? W[15] : grade === 4 ? W[16] : 1));
  return { stability: clamp(stability, 0.001, 36500), difficulty };
}

/** The start of the day of `time`, or of one `days` later, on the clock of the user. */
export function startOfDay(time = Date.now(), days = 0) {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}

/** Rounded, because the day on which the clocks change has 23 or 25 hours. */
const daysBetween = (from: number, to: number) => Math.round((startOfDay(to) - startOfDay(from)) / 864e5);

export const isDue = (note: Note, now = Date.now()) => note.dueAt <= now;

/** The note after a review. A forgotten one is due at once, after the others that wait. */
export function reviewed(note: Note, grade: Grade, now = Date.now()): Note {
  const { stability, difficulty, reviewedAt } = note;
  const memory = remember(stability && difficulty ? { stability, difficulty } : null, reviewedAt ? daysBetween(reviewedAt, now) : 0, grade);
  return { ...note, ...memory, reviewedAt: now, dueAt: grade === 1 ? now : startOfDay(now, Math.max(1, Math.round(memory.stability))) };
}

/** "today", "tomorrow", "in 6 days" or "in 3 months". */
export function dueLabel(dueAt: number, now = Date.now()) {
  const relative = new Intl.RelativeTimeFormat(language(), { numeric: 'auto' });
  const days = Math.max(0, daysBetween(now, dueAt));
  return days < 45 ? relative.format(days, 'day') : relative.format(Math.round(days / 30.4), 'month');
}
