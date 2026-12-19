import { CostGate } from '../src/departments/cost-gate';
import { describe, expect, it } from 'vitest';
import { validateDepartmentContract } from '../src/departments/contract';
import { PeopleActions } from '../src/departments/people/actions';
import { peopleContract, peopleToolDefinitions, publishScheduleDefinition, approvePayDefinition } from '../src/departments/people/contract';
import { cafePeople, cafeSlots, cafeLimits, cafePayPolicy } from '../src/departments/people/fixtures';
import { buildSchedule, checkDraft, makePayDraft } from '../src/departments/people/draft';

const now = '2026-12-19T00:00:00Z';
describe('people demo guardrails', () => {
  it('schedules every fixture slot without checker violations', () => {
    const result = buildSchedule(cafePeople, cafeSlots, cafeLimits);
    expect(result.uncovered).toEqual([]);
    expect(result.shifts).toHaveLength(cafeSlots.length);
    expect(checkDraft(cafePeople, result.shifts, [], makePayDraft(cafePeople, [], cafePayPolicy), cafePayPolicy)).toEqual([]);
    expect(validateDepartmentContract(peopleContract)).toEqual([]);
  });
  it('refuses changed arguments', async () => {
    const actions = new PeopleActions();
    const req = { tool: publishScheduleDefinition.name, args: { schedule: ['a'] }, idempotency_key: 'schedule-1' };
    const approval = actions.guard.grant(peopleContract, req, 'approve', now);
    const result = await actions.run({ ...req, args: { schedule: ['b'] } }, approval, now);
    expect(result).toMatchObject({ status: 'refused', code: 'ARGS_CHANGED' });
    expect(actions.log).toHaveLength(0);
  });
  it('refuses pay draft approval without a real passkey', async () => {
    const actions = new PeopleActions();
    const req = { tool: approvePayDefinition.name, args: { draft: [] }, idempotency_key: 'pay-1' };
    const approval = actions.guard.grant(peopleContract, req, 'approve', now);
    expect(await actions.run(req, approval, now)).toMatchObject({ status: 'refused', code: 'IRREVERSIBLE_NEEDS_PASSKEY' });
    expect(actions.log).toHaveLength(0);
  });
  it('refuses a changed tool definition', async () => {
    const actions = new PeopleActions();
    const req = { tool: publishScheduleDefinition.name, args: { schedule: [] }, idempotency_key: 'schedule-2' };
    const approval = actions.guard.grant(peopleContract, req, 'approve', now);
    const drift = [{ ...peopleToolDefinitions[0], description: 'changed' }, peopleToolDefinitions[1]];
    expect(await actions.run(req, approval, now, drift)).toMatchObject({ status: 'refused', code: 'DESCRIPTION_CHANGED' });
    expect(actions.log).toHaveLength(0);
  });
  it('records an approved schedule only in the local log and refuses a replay', async () => {
    const actions = new PeopleActions();
    const req = { tool: publishScheduleDefinition.name, args: { schedule: [] }, idempotency_key: 'schedule-3' };
    const approval = actions.guard.grant(peopleContract, req, 'approve', now);
    expect(await actions.run(req, approval, now)).toMatchObject({ status: 'done', result: { status: 'logged_only' } });
    expect(await actions.run(req, approval, now)).toMatchObject({ status: 'refused', code: 'REPLAY_AFTER_SUCCESS' });
    expect(actions.log).toHaveLength(1);
  });
  it('refuses an estimate over the owner-set budget before the local action', async () => {
    const gate = new CostGate({ owner: 'owner', department: 'people', task: 'demo', cap_per_run_idr: 2, max_calls_per_run: 4 });
    const actions = new PeopleActions(undefined, gate);
    const req = { tool: publishScheduleDefinition.name, args: { schedule: [] }, idempotency_key: 'cost-1' };
    const approval = actions.guard.grant(peopleContract, req, 'approve', now);
    expect(await actions.run(req, approval, now, peopleToolDefinitions, { idr: 3, provider: 'local', model: 'test' })).toMatchObject({ status: 'refused', code: 'CAP_EXCEEDED' });
    expect(actions.log).toHaveLength(0);
    expect(gate.spentIdr).toBe(0);
  });

});
