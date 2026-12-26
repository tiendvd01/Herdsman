import { describe, expect, it } from 'vitest';
import type { Note } from '@/lib/api';
import { dueLabel, isDue, remember, reviewed, startOfDay, type Grade, type Memory } from '@/lib/noteSchedule';

const at = (month: number, day: number, hour = 0) => new Date(2026, month - 1, day, hour).getTime();
const note: Note = { id: 'n1', question: 'Q', answer: 'A', dueAt: at(3, 1), stability: null, difficulty: null, reviewedAt: null, createdAt: at(2, 28) };

describe('note schedule', () => {
  it('remembers like FSRS-6', () => {
    // Days since the last review and the grade, with the stability and the difficulty that ts-fsrs 6.0.1 gives.
    const reviews: [number, Grade, number, number][] = [
      [0, 3, 2.3065, 2.1181], [2, 3, 10.9643, 2.1112], [11, 1, 1.5383, 7.3922], [0, 3, 1.5712, 7.3801],
      [1, 2, 2.7887, 8.2460], [2, 4, 7.8940, 7.6451], [40, 3, 33.6793, 7.6327],
    ];
    let memory: Memory | null = null;
    for (const [days, grade, stability, difficulty] of reviews) {
      memory = remember(memory, days, grade);
      expect(memory.stability).toBeCloseTo(stability, 3);
      expect(memory.difficulty).toBeCloseTo(difficulty, 3);
    }
  });

  it('brings a note back at the start of a day on the clock of the user', () => {
    const good = reviewed(note, 3, at(3, 1, 23));
    expect(good).toMatchObject({ id: 'n1', reviewedAt: at(3, 1, 23), dueAt: at(3, 3) });
    expect([isDue(good, at(3, 2, 23)), isDue(good, at(3, 3))]).toEqual([false, true]);
    // The next interval counts the days that have really gone by.
    const [onTime, late] = [at(3, 3, 8), at(3, 20, 8)].map((now) => (reviewed(good, 3, now).dueAt - startOfDay(now)) / 864e5);
    expect(late).toBeGreaterThan(onTime);
  });

  it('asks for a forgotten note again on the same day', () => {
    const forgotten = reviewed(note, 1, at(3, 1, 9));
    expect(forgotten.dueAt).toBe(at(3, 1, 9));
    expect(reviewed(forgotten, 3, at(3, 1, 10)).dueAt).toBe(at(3, 2));
  });

  it('says when a note comes back', () => {
    const now = at(3, 1, 22);
    expect([at(3, 1), at(3, 2), at(3, 7), at(4, 11), at(6, 1), at(2, 1)].map((time) => dueLabel(time, now)))
      .toEqual(['today', 'tomorrow', 'in 6 days', 'in 41 days', 'in 3 months', 'today']);
  });
});
