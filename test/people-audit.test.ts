import { describe, expect, it } from 'vitest';
import { auditPeopleChecker } from '../src/departments/people/audit';
import { auditPeopleActions } from '../src/departments/people/action-audit';
describe('BR-030: people planted defects', () => {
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

describe('BR-030: people planted defects beyond the checker rules', () => {
  it('catches every planted pay, guard, cost and receipt defect', async () => {
    const result = await auditPeopleActions();
    expect(result.cleanPassed).toBe(true);
    expect(result.total).toBe(9);
    expect(result.caught).toHaveLength(9);
    expect(result.survivors).toEqual([]);
  });
  it('reports survivors when the checker skips a pay rule', async () => {
    expect((await auditPeopleActions({ skipRules: ['missing_overtime'] })).survivors).toEqual(['pay_multiplier_ignored']);
    expect((await auditPeopleActions({ skipRules: ['below_minimum'] })).survivors).toEqual(['pay_minimum_skipped']);
  });
  it('reports survivors when a guard refusal is switched off', async () => {
    expect((await auditPeopleActions({ guard: ['ARGS_CHANGED'] })).survivors).toEqual(['guard_changed_args_accepted']);
    expect((await auditPeopleActions({ guard: ['REPLAY_AFTER_SUCCESS'] })).survivors).toEqual(['guard_replay_accepted']);
  });
  it('reports a survivor when the cost cap is ignored', async () => {
    expect((await auditPeopleActions({ ignoreCostCap: true })).survivors).toEqual(['cost_cap_ignored']);
  });
  it('reports survivors when the verifier skips a structural check', async () => {
    expect((await auditPeopleActions({ verifier: ['KEY_REPLAYED'] })).survivors).toEqual(['refusal_written_as_approved']);
    expect((await auditPeopleActions({ verifier: ['CHECK_OUTCOME_MISMATCH'] })).survivors).toEqual(['held_written_as_approved']);
    expect((await auditPeopleActions({ verifier: ['APPROVAL_MISSING'] })).survivors).toEqual(['refusal_without_approval']);
  });
});
