import { describe, expect, it } from 'vitest';
import { auditPeopleChecker } from '../src/departments/people/audit';
describe('people planted defects', () => {
  it('catches all known synthetic examples', () => {
    const result = auditPeopleChecker();
    expect(result.cleanPassed).toBe(true);
    expect(result.total).toBe(12);
    expect(result.caught).toHaveLength(12);
    expect(result.survivors).toEqual([]);
  });
  it('reports survivors when a rule is disabled', () => {
    expect(auditPeopleChecker(['on_leave']).survivors).toEqual(['on_leave', 'on_leave_list']);
  });
});
