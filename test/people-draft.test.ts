import { describe, expect, it } from 'vitest';
import { buildSchedule, checkDraft, makePayDraft, type Person, type Policy } from '../src/departments/people/draft';

const people: Person[] = [{ key: 'staff-a', available: [0, 1, 2, 3, 4, 5], leave: [2], hourlyRate: 20 }];
const policy: Policy = { maxShift: 8, minHourly: 15, overtimeAfter: 8, overtimeMultiplier: 1.5 };
describe('BR-030: people draft', () => {
  it('leaves a shift uncovered while the person is on leave', () => {
    expect(buildSchedule(people, [{ day: 2, start: 8, end: 16 }], { maxDailyHours: 8, maxWeeklyHours: 40, minRestHours: 10 }).uncovered).toEqual([0]);
  });
  it('reports slots that violate the rest gap or weekly limit', () => {
    const result = buildSchedule(people, [{day: 0, start: 16, end: 24}, {day: 1, start: 6, end: 10}, {day: 3, start: 8, end: 16}], { maxDailyHours: 8, maxWeeklyHours: 8, minRestHours: 10 });
    expect(result.shifts).toHaveLength(1);
    expect(result.uncovered).toEqual([1, 2]);
  });
  it('rejects invalid limits', () => {
    expect(() => buildSchedule(people, [], { maxDailyHours: NaN, maxWeeklyHours: 40, minRestHours: 10 })).toThrow('INVALID_LIMIT');
  });
  it('flags missing overtime in an altered pay draft', () => {
    const attendance = [{ person: 'staff-a', day: 1, hours: 9 }];
    const pay = makePayDraft(people, attendance, policy);
    expect(pay[0]?.overtime).toBe(30);
    expect(checkDraft(people, [], attendance, [{ ...pay[0]!, overtime: 0 }], policy)).toContain('missing_overtime');
  });
  it('aggregates split attendance before overtime and flags the owner minimum', () => {
    const result = makePayDraft(people, [{ person: 'staff-a', day: 1, hours: 5 }, { person: 'staff-a', day: 1, hours: 5 }], { ...policy, minHourly: 25 });
    expect(result[0]).toMatchObject({ hours: 10, regular: 160, overtime: 60, total: 220, belowMinimum: true });
  });
  it('rejects unknown attendance and invalid rates', () => {
    expect(() => makePayDraft(people, [{ person: 'unknown', day: 0, hours: 1 }], policy)).toThrow('INVALID_ATTENDANCE');
    expect(() => makePayDraft(people, [], { ...policy, overtimeMultiplier: NaN })).toThrow('INVALID_PAY_POLICY');
  });

  it('enforces prior-week rest and rolling hours', () => {
    const limits = { maxDailyHours: 8, maxWeeklyHours: 8, minRestHours: 12 };
    const prior = [{ person: 'staff-a', day: -1, start: 16, end: 24 }];
    expect(buildSchedule(people, [{ day: 0, start: 8, end: 16 }], limits, prior).uncovered).toEqual([0]);
    expect(buildSchedule(people, [{ day: 1, start: 8, end: 16 }], limits, prior).uncovered).toEqual([0]);
    expect(() => buildSchedule(people, [], limits, [{ ...prior[0]!, day: -8 }])).toThrow('INVALID_PREVIOUS_SHIFT');
  });
  it('checks each person against that person only when several people have attendance', () => {
    const two: Person[] = [people[0]!, { key: 'staff-b', available: [0], leave: [], hourlyRate: 20 }];
    const attendance = [{ person: 'staff-a', day: 1, hours: 9 }, { person: 'staff-b', day: 1, hours: 9 }];
    const pay = makePayDraft(two, attendance, policy);
    expect(checkDraft(two, [], attendance, pay, policy)).toEqual([]);
    pay[1]!.overtime = 0;
    expect(checkDraft(two, [], attendance, pay, policy)).toEqual(['missing_overtime']);
  });
});
