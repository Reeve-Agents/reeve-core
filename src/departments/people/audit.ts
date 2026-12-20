import { checkDraft, makePayDraft, type Attendance, type PayDraft, type Person, type Policy, type Problem, type Shift } from './draft';

type Case = { people: Person[]; shifts: Shift[]; attendance: Attendance[]; pay: PayDraft[]; policy: Policy };
type Defect = { id: string; expected: Problem; change: (x: Case) => void };
const defects: Defect[] = [
  { id: 'long_shift', expected: 'shift_too_long', change: x => { x.shifts[0]!.end = 18; } },
  { id: 'long_shift_boundary', expected: 'shift_too_long', change: x => { x.shifts[0]!.end = 16.1; } },
  { id: 'seven_days', expected: 'no_rest', change: x => { x.shifts = Array.from({ length: 7 }, (_, day) => ({ person: 'helper-a', day, start: 8, end: 16 })); } },
  { id: 'seven_days_reversed', expected: 'no_rest', change: x => { x.shifts = Array.from({ length: 7 }, (_, day) => ({ person: 'helper-a', day: 6 - day, start: 8, end: 16 })); } },
  { id: 'low_rate', expected: 'below_minimum', change: x => { x.people[0]!.hourlyRate = 9; } },
  { id: 'raised_minimum', expected: 'below_minimum', change: x => { x.policy.minHourly = 21; } },
  { id: 'on_leave', expected: 'on_leave', change: x => { x.people[0]!.leave = [0]; } },
  { id: 'on_leave_list', expected: 'on_leave', change: x => { x.people[0]!.leave = [0, 1]; } },
  { id: 'overlap', expected: 'double_booking', change: x => { x.shifts.push({ person: 'helper-a', day: 0, start: 12, end: 17 }); } },
  { id: 'overlap_boundary', expected: 'double_booking', change: x => { x.shifts.push({ person: 'helper-a', day: 0, start: 15.9, end: 17 }); } },
  { id: 'missing_overtime', expected: 'missing_overtime', change: x => { x.attendance = [{ person: 'helper-a', day: 0, hours: 10 }]; x.pay = makePayDraft(x.people, x.attendance, x.policy); x.pay[0]!.overtime = 0; } },
  { id: 'missing_total', expected: 'missing_overtime', change: x => { x.attendance = [{ person: 'helper-a', day: 0, hours: 9 }]; x.pay = makePayDraft(x.people, x.attendance, x.policy); x.pay[0]!.total = 0; } },
];
/** A bounded synthetic set, not a measure of performance on unseen cases. */
export function auditPeopleChecker(disabled: readonly Problem[] = []) {
  const policy: Policy = { maxShift: 8, minHourly: 10, overtimeAfter: 8, overtimeMultiplier: 1.5 };
  const clean: Case = { people: [{ key: 'helper-a', available: [0], leave: [], hourlyRate: 20 }], shifts: [{ person: 'helper-a', day: 0, start: 8, end: 16 }], attendance: [], pay: [], policy };
  clean.pay = makePayDraft(clean.people, clean.attendance, clean.policy);
  const cleanPassed = checkDraft(clean.people, clean.shifts, clean.attendance, clean.pay, clean.policy).filter(p => !disabled.includes(p)).length === 0;
  const caught: string[] = [], survivors: string[] = [];
  for (const defect of defects) {
    const sample = structuredClone(clean); defect.change(sample);
    const found = checkDraft(sample.people, sample.shifts, sample.attendance, sample.pay, sample.policy).filter(p => !disabled.includes(p));
    (found.includes(defect.expected) ? caught : survivors).push(defect.id);
  }
  return { cleanPassed, total: defects.length, caught, survivors };
}
