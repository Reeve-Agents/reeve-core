import { CostGate } from '../src/departments/cost-gate';
import { describe, expect, it } from 'vitest';
import { validateDepartmentContract } from '../src/departments/contract';
import { PeopleActions } from '../src/departments/people/actions';
import { peopleContract, peopleToolDefinitions, publishScheduleDefinition, approvePayDefinition } from '../src/departments/people/contract';
import { cafePeople, cafeSlots, cafeLimits, cafePayPolicy } from '../src/departments/people/fixtures';
import { buildSchedule, checkDraft, makePayDraft } from '../src/departments/people/draft';
import { exportPeopleReceipts } from '../src/departments/people/receipt-export';
import { verifyReceiptExport } from '../src/departments/receipt-verifier';
const now = '2026-12-19T00:00:00Z';
describe('people demo guardrails', () => {
  it('schedules fixture slots without checker violations', () => {
    const result = buildSchedule(cafePeople, cafeSlots, cafeLimits);
    expect(result.uncovered).toEqual([]);
    expect(result.shifts).toHaveLength(cafeSlots.length);
    expect(checkDraft(cafePeople, result.shifts, [], makePayDraft(cafePeople, [], cafePayPolicy), cafePayPolicy)).toEqual([]);
    expect(validateDepartmentContract(peopleContract)).toEqual([]);
  });
  it('records bound refusals and a log-only success in a verifiable chain', async () => {
    const actions = new PeopleActions();
    const prep = actions.prepare(publishScheduleDefinition.name, 'week', 'slot', { schedule: ['a'] }, now);
    if (!prep.ok) throw new Error(prep.code);
    expect(await actions.run(prep.ticket, now, { schedule: ['b'] })).toMatchObject({ status: 'refused', code: 'ARGS_CHANGED' });
    expect(await actions.run(prep.ticket, now, undefined, [{ ...peopleToolDefinitions[0], description: 'drift' }])).toMatchObject({ status: 'refused', code: 'DESCRIPTION_CHANGED' });
    expect(await actions.run(prep.ticket, now)).toMatchObject({ status: 'done' });
    expect(await actions.run(prep.ticket, now)).toMatchObject({ status: 'refused', code: 'REPLAY_AFTER_SUCCESS' });
    expect(actions.log).toHaveLength(1);
    const doc = exportPeopleReceipts(actions.store.receipts, peopleContract);
    expect(verifyReceiptExport(JSON.stringify(doc))).toMatchObject({ ok: true, receipt_count: 4 });
    doc.receipts[0]!.usage.cost_idr = 1;
    expect(verifyReceiptExport(JSON.stringify(doc))).toMatchObject({ ok: false, code: 'CONTENT_HASH' });
  });
  it('refuses pay and cost before grant without writing a receipt', () => {
    const gate = new CostGate({ owner: 'owner', department: 'people', task: 'demo', cap_per_run_idr: 2, max_calls_per_run: 4 });
    const actions = new PeopleActions(gate);
    expect(actions.prepare(approvePayDefinition.name, 'week', 'pay-a', { draft: [] }, now)).toMatchObject({ ok: false, code: 'IRREVERSIBLE_NEEDS_PASSKEY' });
    expect(actions.prepare(publishScheduleDefinition.name, 'week', 'slot', { schedule: [] }, now, { idr: 3, provider: 'local', model: 'test' })).toMatchObject({ ok: false, code: 'CAP_EXCEEDED' });
    expect(actions.store.receipts).toHaveLength(0);
  });
});
