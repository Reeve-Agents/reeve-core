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
export interface PayDraft { person: string; hours: number; regular: number; overtime: number; total: number; belowMinimum: boolean }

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

/** Previous-week days are -7 through -1; the rolling week is 168 hours. */
export function checkScheduleLimits(shifts: readonly Shift[], previous: readonly Shift[], limits: ScheduleLimits): Array<'REST_GAP' | 'DAILY_LIMIT' | 'ROLLING_LIMIT'> {
  const problems = new Set<'REST_GAP' | 'DAILY_LIMIT' | 'ROLLING_LIMIT'>();
  for (const person of new Set(shifts.map(s => s.person))) {
    const current = shifts.filter(s => s.person === person);
    const all = [...previous.filter(s => s.person === person), ...current];
    for (const shift of current) {
      const a = shift.day * 24 + shift.start, b = shift.day * 24 + shift.end;
      if (all.some(other => other !== shift && (() => { const c = other.day * 24 + other.start, d = other.day * 24 + other.end; return b <= c ? c - b < limits.minRestHours : d <= a ? a - d < limits.minRestHours : true; })())) problems.add('REST_GAP');
      if (current.filter(s => s.day === shift.day).reduce((sum,s) => sum + s.end - s.start, 0) > limits.maxDailyHours) problems.add('DAILY_LIMIT');
    }
    const ends = all.flatMap(s => [s.day * 24 + s.end, s.day * 24 + s.start + 168]);
    for (const end of ends) {
      const hours = all.reduce((sum,s) => sum + Math.max(0, Math.min(end, s.day * 24 + s.end) - Math.max(end - 168, s.day * 24 + s.start)), 0);
      if (hours > limits.maxWeeklyHours) problems.add('ROLLING_LIMIT');
    }
  }
  return [...problems];
}

/** Each slot is covered or its index is returned. Times are local hour offsets in one week. */
export function buildSchedule(people: readonly Person[], openings: readonly Omit<Shift, 'person'>[], limits: ScheduleLimits, previous: readonly Shift[] = []): { shifts: Shift[]; uncovered: number[] } {
  if (previous.some(s => !people.some(p => p.key === s.person) || !Number.isInteger(s.day) || s.day < -7 || s.day > -1 || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start < 0 || s.end > 24 || s.start >= s.end)) throw new Error('INVALID_PREVIOUS_SHIFT');
  const issues = validateScheduleInput(people, openings, limits);
  if (issues.length) throw new Error(`INVALID_INPUT: ${issues.join(', ')}`);
  const shifts: Shift[] = [];
  const uncovered: number[] = [];
  for (const [i, opening] of openings.entries()) {
    const candidate = people.find(p => p.available.includes(opening.day) && !p.leave.includes(opening.day)
      && checkScheduleLimits([...shifts, { ...opening, person: p.key }], previous, limits).length === 0);
    if (candidate) shifts.push({ ...opening, person: candidate.key });
    else uncovered.push(i);
  }
  return { shifts, uncovered };
}

/** Rates, overtime and minimum are owner-set parameters; legal review pending. */
export function makePayDraft(people: readonly Person[], attendance: readonly Attendance[], policy: Policy): PayDraft[] {
  if (![policy.minHourly, policy.overtimeAfter, policy.overtimeMultiplier].every(Number.isFinite) || policy.minHourly < 0 || policy.overtimeAfter <= 0 || policy.overtimeMultiplier < 1) throw new Error('INVALID_PAY_POLICY');
  if (new Set(people.map(p => p.key)).size !== people.length || people.some(p => !p.key.trim() || !Number.isFinite(p.hourlyRate) || p.hourlyRate < 0)) throw new Error('INVALID_PAY_PERSON');
  if (attendance.some(a => !people.some(p => p.key === a.person) || !Number.isInteger(a.day) || a.day < 0 || a.day > 6 || !Number.isFinite(a.hours) || a.hours < 0 || a.hours > 24)) throw new Error('INVALID_ATTENDANCE');
  return people.map((p) => {
    const daily = new Map<number, number>();
    for (const row of attendance.filter(a => a.person === p.key)) daily.set(row.day, (daily.get(row.day) ?? 0) + row.hours);
    if ([...daily.values()].some(hours => hours > 24)) throw new Error('INVALID_ATTENDANCE');
    const values = [...daily.values()];
    const hours = values.reduce((n, h) => n + h, 0);
    const regular = values.reduce((n, h) => n + Math.min(h, policy.overtimeAfter) * p.hourlyRate, 0);
    const overtime = values.reduce((n, h) => n + Math.max(0, h - policy.overtimeAfter) * p.hourlyRate * policy.overtimeMultiplier, 0);
    return { person: p.key, hours, regular, overtime, total: regular + overtime, belowMinimum: p.hourlyRate < policy.minHourly };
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
    const expected = makePayDraft([p], attendance.filter((v) => v.person === p.key), policy)[0];
    const actual = pay.find((v) => v.person === p.key);
    if (expected && expected.overtime > 0 && (!actual || actual.overtime < expected.overtime || actual.total < expected.total)) problems.add('missing_overtime');
  }
  return [...problems];
}
