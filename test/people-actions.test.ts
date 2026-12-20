import { CostGate } from '../src/departments/cost-gate';
import { describe, expect, it } from 'vitest';
import { validateDepartmentContract } from '../src/departments/contract';
import { PeopleActions, type PeopleDraftInput } from '../src/departments/people/actions';
import { peopleContract, peopleToolDefinitions, publishScheduleDefinition, approvePayDefinition } from '../src/departments/people/contract';
import { cafePeople, cafeSlots, cafeLimits, cafePayPolicy } from '../src/departments/people/fixtures';
import { buildSchedule, checkDraft, makePayDraft } from '../src/departments/people/draft';
import { exportPeopleReceipts } from '../src/departments/people/receipt-export';
import { verifyReceiptExport } from '../src/departments/receipt-verifier';
const now = '2026-12-19T00:00:00Z';
function cleanDraft(): PeopleDraftInput {
  const shifts = buildSchedule(cafePeople, cafeSlots, cafeLimits).shifts;
  return { people: structuredClone(cafePeople), shifts, attendance: [], pay: makePayDraft(cafePeople, [], cafePayPolicy), policy: { ...cafePayPolicy }, limits: { ...cafeLimits } };
}
function badSchedule(): PeopleDraftInput {
  const d = cleanDraft();
  d.shifts[0] = { ...d.shifts[0]!, end: 20 };
  return d;
}
describe('BR-030: people demo guardrails', () => {
  it('schedules fixture slots without checker violations', () => {
    const result = buildSchedule(cafePeople, cafeSlots, cafeLimits);
    expect(result.uncovered).toEqual([]);
    expect(result.shifts).toHaveLength(cafeSlots.length);
    expect(checkDraft(cafePeople, result.shifts, [], makePayDraft(cafePeople, [], cafePayPolicy), cafePayPolicy)).toEqual([]);
    expect(validateDepartmentContract(peopleContract)).toEqual([]);
  });
  it('records bound refusals and a log-only success in a verifiable chain', async () => {
    const actions = new PeopleActions();
    const prep = actions.prepare(publishScheduleDefinition.name, 'week', 'slot', cleanDraft(), now);
    if (!prep.ok) throw new Error(prep.code);
    expect(await actions.run(prep.ticket, now, { schedule: [] })).toMatchObject({ status: 'refused', code: 'ARGS_CHANGED' });
    expect(await actions.run(prep.ticket, now, undefined, [{ ...peopleToolDefinitions[0], description: 'drift' }])).toMatchObject({ status: 'refused', code: 'DESCRIPTION_CHANGED' });
    expect(await actions.run(prep.ticket, now)).toMatchObject({ status: 'done' });
    expect(await actions.run(prep.ticket, now)).toMatchObject({ status: 'refused', code: 'REPLAY_AFTER_SUCCESS' });
    expect(actions.log).toHaveLength(1);
    const doc = exportPeopleReceipts(actions.store.receipts, peopleContract);
    expect(verifyReceiptExport(JSON.stringify(doc))).toMatchObject({ ok: true, receipt_count: 4 });
    doc.receipts[0]!.usage.cost_idr = 1;
    expect(verifyReceiptExport(JSON.stringify(doc))).toMatchObject({ ok: false, code: 'CONTENT_HASH' });
  });
  it('BR-023, BR-027, BR-030: refuses pay and cost before grant without writing a receipt', () => {
    const gate = new CostGate({ owner: 'owner', department: 'people', task: 'demo', cap_per_run_idr: 2, max_calls_per_run: 4 });
    const actions = new PeopleActions(gate);
    expect(actions.prepare(approvePayDefinition.name, 'week', 'pay-a', cleanDraft(), now)).toMatchObject({ ok: false, code: 'IRREVERSIBLE_NEEDS_PASSKEY' });
    expect(actions.prepare(publishScheduleDefinition.name, 'week', 'slot', cleanDraft(), now, { idr: 3, provider: 'local', model: 'test' })).toMatchObject({ ok: false, code: 'CAP_EXCEEDED' });
    expect(actions.store.receipts).toHaveLength(0);
  });
  it('holds a violating schedule with one receipt and never grants it', async () => {
    const actions = new PeopleActions();
    const result = actions.prepare(publishScheduleDefinition.name, 'week', 'slot', badSchedule(), now);
    expect(result).toMatchObject({ ok: false, code: 'CHECK_FAILED' });
    if (result.ok || !('issues' in result)) throw new Error('expected a held draft');
    expect(result.issues).toContain('shift_too_long');
    expect(actions.store.receipts).toHaveLength(1);
    expect(actions.store.receipts[0]).toMatchObject({ approval: null, check: { passed: false }, action: { status: 'held_check_failed', tool: publishScheduleDefinition.name } });
    expect(await actions.run('anything', now)).toMatchObject({ status: 'refused', code: 'NOT_GRANTED' });
    expect(actions.log).toHaveLength(0);
    const doc = exportPeopleReceipts(actions.store.receipts, peopleContract);
    expect(verifyReceiptExport(JSON.stringify(doc))).toMatchObject({ ok: true, receipt_count: 1 });
  });
  it('holds a violating pay draft even though the pay tool is also refused for passkey', () => {
    const actions = new PeopleActions();
    const d = cleanDraft();
    d.attendance = [{ person: 'helper-a', day: 0, hours: 10 }];
    d.pay = makePayDraft(d.people, d.attendance, d.policy);
    d.pay[0]!.overtime = 0;
    expect(actions.prepare(approvePayDefinition.name, 'week', 'pay-a', d, now)).toMatchObject({ ok: false, code: 'CHECK_FAILED', issues: ['missing_overtime'] });
    expect(actions.store.receipts[0]).toMatchObject({ approval: null, check: { passed: false }, action: { tool: approvePayDefinition.name, status: 'held_check_failed' } });
  });
  it('holds cross-week limit violations and fails closed when the checker throws', () => {
    const actions = new PeopleActions();
    const d = cleanDraft();
    const prior = [{ person: d.shifts[0]!.person, day: -1, start: 16, end: 24 }];
    expect(actions.prepare(publishScheduleDefinition.name, 'w', 'a', { ...d, previous: prior }, now)).toMatchObject({ ok: false, code: 'CHECK_FAILED' });
    const broken = { ...d, attendance: [{ person: 'nobody', day: 0, hours: 1 }] };
    expect(actions.prepare(publishScheduleDefinition.name, 'w', 'b', broken, now)).toMatchObject({ ok: false, code: 'CHECK_FAILED', issues: ['checker_error'] });
    expect(actions.store.receipts).toHaveLength(2);
  });
  it('returns the same held receipt for a repeat, and a fixed draft is still grantable', async () => {
    const actions = new PeopleActions();
    const first = actions.prepare(publishScheduleDefinition.name, 'week', 'slot', badSchedule(), now);
    const second = actions.prepare(publishScheduleDefinition.name, 'week', 'slot', badSchedule(), now);
    expect(actions.store.receipts).toHaveLength(1);
    expect(first).toEqual(second);
    const fixed = actions.prepare(publishScheduleDefinition.name, 'week', 'slot', cleanDraft(), now);
    if (!fixed.ok) throw new Error(JSON.stringify(fixed));
    expect(await actions.run(fixed.ticket, now)).toMatchObject({ status: 'done' });
    expect(verifyReceiptExport(JSON.stringify(exportPeopleReceipts(actions.store.receipts, peopleContract)))).toMatchObject({ ok: true, receipt_count: 2 });
  });
  it('records the real rule count of a passing check in the grant receipt', async () => {
    const actions = new PeopleActions();
    const prep = actions.prepare(publishScheduleDefinition.name, 'week', 'slot', cleanDraft(), now);
    if (!prep.ok) throw new Error(JSON.stringify(prep));
    await actions.run(prep.ticket, now);
    expect(actions.store.receipts[0]).toMatchObject({ check: { passed: true, rules_run: 9, issue_rules: [] } });
  });
});
