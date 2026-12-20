import type { Person, Policy, ScheduleLimits, Shift } from './draft';

/** Synthetic cafe. All values are owner sets; legal review pending. */
export const cafePeople: Person[] = ['helper-a', 'helper-b', 'helper-c', 'helper-d'].map(key => ({
  key, available: [0, 1, 2, 3, 4, 5, 6], leave: [], hourlyRate: 20000,
}));
export const cafeSlots: Omit<Shift, 'person'>[] = Array.from({ length: 7 }, (_, day) => ({ day, start: 8, end: 16 }));
export const cafeLimits: ScheduleLimits = { maxDailyHours: 8, maxWeeklyHours: 24, minRestHours: 12 };
export const cafePayPolicy: Policy = { maxShift: 8, minHourly: 20000, overtimeAfter: 8, overtimeMultiplier: 1.5 };
