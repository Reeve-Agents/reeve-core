/** Synthetic draft calculations. No connector, approval or payment is performed here. */
export interface Person {
  key: string;
  available: number[];
  leave: number[];
  hourlyRate: number;
}
export interface Shift { person: string; day: number; start: number; end: number }
export interface Attendance { person: string; day: number; hours: number }
export interface Policy { maxShift: number; minHourly: number; overtimeAfter: number; overtimeMultiplier: number }
export interface PayDraft { person: string; hours: number; regular: number; overtime: number; total: number }

/** Limits are owner-set demo parameters, subject to legal review. */
export interface ScheduleLimits { maxDailyHours: number; maxWeeklyHours: number; minRestHours: number }
export type InputIssue = 'INVALID_LIMIT' | 'INVALID_PERSON' | 'DUPLICATE_PERSON' | 'INVALID_SLOT';
export function validateScheduleInput(people: readonly Person[], openings: readonly Omit<Shift, 'person'>[], limits: ScheduleLimits): InputIssue[] {
  const issues = new Set<InputIssue>();
  if (![limits.maxDailyHours, limits.maxWeeklyHours].every(x => Number.isFinite(x) && x > 0) || !Number.isFinite(limits.minRestHours) || limits.minRestHours < 0) issues.add('INVALID_LIMIT');
  if (people.some(p => !p.key.trim() || !Number.isFinite(p.hourlyRate) || p.hourlyRate < 0 || [...p.available, ...p.leave].some(d => !Number.isInteger(d) || d < 0 || d > 6))) issues.add('INVALID_PERSON');
  if (new Set(people.map(p => p.key)).size !== people.length) issues.add('DUPLICATE_PERSON');
  if (openings.some(s => !Number.isInteger(s.day) || s.day < 0 || s.day > 6 || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start < 0 || s.end > 24 || s.start >= s.end)) issues.add('INVALID_SLOT');
  return [...issues];
}

/** Each slot is covered or its index is returned. Times are local hour offsets in one week. */
export function buildSchedule(people: readonly Person[], openings: readonly Omit<Shift, 'person'>[], limits: ScheduleLimits): { shifts: Shift[]; uncovered: number[] } {
  const issues = validateScheduleInput(people, openings, limits);
  if (issues.length) throw new Error(`INVALID_INPUT: ${issues.join(', ')}`);
  const shifts: Shift[] = [];
  const uncovered: number[] = [];
  for (const [i, opening] of openings.entries()) {
    const duration = opening.end - opening.start;
    const start = opening.day * 24 + opening.start, end = opening.day * 24 + opening.end;
    const candidate = people.find((p) => {
      if (!p.available.includes(opening.day) || p.leave.includes(opening.day)) return false;
      const assigned = shifts.filter(s => s.person === p.key);
      const daily = assigned.filter(s => s.day === opening.day).reduce((n,s) => n + s.end - s.start, 0);
      const weekly = assigned.reduce((n,s) => n + s.end - s.start, 0);
      return daily + duration <= limits.maxDailyHours && weekly + duration <= limits.maxWeeklyHours && assigned.every(s => {
        const a = s.day * 24 + s.start, b = s.day * 24 + s.end;
        return end <= a ? a - end >= limits.minRestHours : b <= start && start - b >= limits.minRestHours;
      });
    });
    if (candidate) shifts.push({ ...opening, person: candidate.key });
    else uncovered.push(i);
  }
  return { shifts, uncovered };
}

/** Overtime is calculated per attendance row; the rule is a demo parameter, not legal advice. */
export function makePayDraft(people: readonly Person[], attendance: readonly Attendance[], policy: Policy): PayDraft[] {
  return people.map((p) => {
    const rows = attendance.filter((a) => a.person === p.key);
    const hours = rows.reduce((n, a) => n + a.hours, 0);
    const regular = rows.reduce((n, a) => n + Math.min(a.hours, policy.overtimeAfter) * p.hourlyRate, 0);
    const overtime = rows.reduce((n, a) => n + Math.max(0, a.hours - policy.overtimeAfter) * p.hourlyRate * policy.overtimeMultiplier, 0);
    return { person: p.key, hours, regular, overtime, total: regular + overtime };
  });
}

export type Problem = 'shift_too_long' | 'no_rest' | 'below_minimum' | 'missing_overtime' | 'on_leave' | 'double_booking';
export function checkDraft(people: readonly Person[], shifts: readonly Shift[], attendance: readonly Attendance[], pay: readonly PayDraft[], policy: Policy): Problem[] {
  const problems = new Set<Problem>();
  for (const p of people) {
    const assigned = shifts.filter((s) => s.person === p.key);
    if (assigned.some((s) => s.end - s.start > policy.maxShift)) problems.add('shift_too_long');
    if (new Set(assigned.map((s) => s.day)).size >= 7) problems.add('no_rest');
    if (p.hourlyRate < policy.minHourly) problems.add('below_minimum');
    if (assigned.some((s) => p.leave.includes(s.day))) problems.add('on_leave');
    if (assigned.some((s, i) => assigned.slice(i + 1).some((t) => s.day === t.day && s.start < t.end && t.start < s.end))) problems.add('double_booking');
    const expected = makePayDraft([p], attendance, policy)[0];
    const actual = pay.find((v) => v.person === p.key);
    if (expected && expected.overtime > 0 && (!actual || actual.overtime < expected.overtime || actual.total < expected.total)) problems.add('missing_overtime');
  }
  return [...problems];
}
