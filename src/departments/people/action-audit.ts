import { CostGate } from '../cost-gate';
import type { GuardCode } from '../action-approval';
import { ReceiptStore } from '../marketing/receipts';
import { GENESIS_HASH, receiptHashOf, verifyReceiptExport, type VerifyCode } from '../receipt-verifier';
import { PeopleActions, type PeopleDraftInput } from './actions';
import { approvePayDefinition, peopleContract, publishScheduleDefinition } from './contract';
import { buildSchedule, makePayDraft } from './draft';
import { cafeLimits, cafePayPolicy, cafePeople, cafeSlots } from './fixtures';
import { exportPeopleReceipts } from './receipt-export';

/*
 * Planted defects beyond the checker rules: pay maths, the guard path, the cost gate and the receipts.
 * Each defect is planted in one known way. It is caught only when the real system refuses it for the right reason
 * and no action ran. Anything else is a survivor. The test suite also weakens one part on purpose to prove that
 * survivors are reported. Synthetic data; a bounded set, not a measure on unseen cases.
 */

/** Test only: weaken one part, to show that the audit then lists survivors. */
export interface PeopleAuditWeakening {
  /** Checker rules to skip, for example missing_overtime. */
  skipRules?: string[];
  /** Guard refusals to switch off, for example ARGS_CHANGED. */
  guard?: GuardCode[];
  /** Give the cost gate a cap it never reaches. */
  ignoreCostCap?: boolean;
  /** Verifier checks to skip. */
  verifier?: VerifyCode[];
}

export interface PeopleActionAuditResult { cleanPassed: boolean; total: number; caught: string[]; survivors: string[] }

const t0 = '2026-12-19T00:00:00Z';
const SCHEDULE = publishScheduleDefinition.name;
const PAY = approvePayDefinition.name;
// The exported receipts are plain JSON, so the audit handles them as untyped data on purpose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;

function cleanDraft(): PeopleDraftInput {
  const shifts = buildSchedule(cafePeople, cafeSlots, cafeLimits).shifts;
  return { people: structuredClone(cafePeople), shifts, attendance: [], pay: makePayDraft(cafePeople, [], cafePayPolicy), policy: { ...cafePayPolicy }, limits: { ...cafeLimits } };
}
/** One helper worked 10 hours on day 0, so two hours are overtime. */
function overtimeDraft(change: (d: PeopleDraftInput) => void): PeopleDraftInput {
  const d = cleanDraft();
  d.attendance = [{ person: 'helper-a', day: 0, hours: 10 }];
  d.pay = makePayDraft(d.people, d.attendance, d.policy);
  change(d);
  return d;
}
function make(w: PeopleAuditWeakening, cap = 0): PeopleActions {
  const gate = new CostGate({ owner: 'owner', department: 'people', task: 'audit', cap_per_run_idr: w.ignoreCostCap ? Number.MAX_SAFE_INTEGER : cap, max_calls_per_run: 100 });
  return new PeopleActions(gate, new ReceiptStore(), { guard: { disable: w.guard }, skipRules: w.skipRules });
}
/** The draft is held with one failed-check receipt, no approval, and nothing ran. */
function heldFor(actions: PeopleActions, tool: string, draft: PeopleDraftInput, rule: string): boolean {
  const result = actions.prepare(tool, 'week', 'slot', draft, t0);
  if (result.ok || result.code !== 'CHECK_FAILED' || !('issues' in result)) return false;
  const [receipt] = actions.store.receipts;
  return result.issues.includes(rule) && actions.store.receipts.length === 1 && receipt?.approval === null && receipt.action.status === 'held_check_failed' && actions.log.length === 0;
}
async function granted(actions: PeopleActions): Promise<string> {
  const prep = actions.prepare(SCHEDULE, 'week', 'slot', cleanDraft(), t0);
  if (!prep.ok) throw new Error(prep.code);
  return prep.ticket;
}

/** What a forger does to one receipt: recompute its hash, then every link and the header. */
function rechain(doc: J): void {
  let prev = GENESIS_HASH;
  for (const r of doc.receipts) {
    r.prev_hash = prev;
    const { receipt_hash: _old, ...body } = r;
    r.receipt_hash = receiptHashOf(body);
    prev = r.receipt_hash;
  }
  doc.head_hash = prev;
}
/** A chain with a held draft, a refused change, a log-only success and a refused replay. */
async function realChain(): Promise<{ text: string; doc: J }> {
  const actions = make({});
  const held = cleanDraft();
  held.shifts[0] = { ...held.shifts[0]!, end: 20 };
  actions.prepare(SCHEDULE, 'week', 'slot-held', held, t0);
  const ticket = await granted(actions);
  await actions.run(ticket, t0, { schedule: [] });
  await actions.run(ticket, t0);
  await actions.run(ticket, t0);
  const doc = JSON.parse(JSON.stringify(exportPeopleReceipts(actions.store.receipts, peopleContract)));
  return { text: JSON.stringify(doc, null, 2), doc };
}
function forgedChain(doc: J, change: (receipts: J[]) => void, expect: VerifyCode, position: number, w: PeopleAuditWeakening): boolean {
  const copy = structuredClone(doc);
  change(copy.receipts);
  rechain(copy);
  const verdict = verifyReceiptExport(JSON.stringify(copy, null, 2), { disable: w.verifier });
  return !verdict.ok && verdict.code === expect && verdict.position === position;
}

interface ActionDefect { id: string; layer: 'pay' | 'guard' | 'cost' | 'receipt'; caught(w: PeopleAuditWeakening, chain: { text: string; doc: J }): Promise<boolean> | boolean }
export const peopleActionDefects: ActionDefect[] = [
  // Pay: the draft carries a wrong number, so the checker must hold it before approval.
  { id: 'pay_multiplier_ignored', layer: 'pay', caught: w => heldFor(make(w), PAY, overtimeDraft(d => { d.pay = makePayDraft(d.people, d.attendance, { ...d.policy, overtimeMultiplier: 1 }); }), 'missing_overtime') },
  { id: 'pay_minimum_skipped', layer: 'pay', caught: w => heldFor(make(w), PAY, overtimeDraft(d => { d.people[0]!.hourlyRate = 15000; d.pay = makePayDraft(d.people, d.attendance, d.policy); d.pay[0]!.belowMinimum = false; }), 'below_minimum') },
  // Guard path: the approval is for one exact action, once.
  { id: 'guard_changed_args_accepted', layer: 'guard', async caught(w) {
    const actions = make(w);
    const ticket = await granted(actions);
    const result = await actions.run(ticket, t0, { schedule: [] });
    return result.status === 'refused' && result.code === 'ARGS_CHANGED' && actions.log.length === 0;
  } },
  { id: 'guard_replay_accepted', layer: 'guard', async caught(w) {
    const actions = make(w);
    const ticket = await granted(actions);
    const first = await actions.run(ticket, t0);
    const second = await actions.run(ticket, t0);
    return first.status === 'done' && second.status === 'refused' && second.code === 'REPLAY_AFTER_SUCCESS' && actions.log.length === 1;
  } },
  // Cost gate: a call over the cap or with no known price is refused before a grant, with nothing recorded.
  { id: 'cost_cap_ignored', layer: 'cost', caught(w) {
    const actions = make(w, 1000);
    const result = actions.prepare(SCHEDULE, 'week', 'slot', cleanDraft(), t0, { idr: 5000, provider: 'local', model: 'test' });
    return !result.ok && result.code === 'CAP_EXCEEDED' && actions.gate.spentIdr === 0 && actions.store.receipts.length === 0;
  } },
  { id: 'cost_unknown_price_accepted', layer: 'cost', caught(w) {
    const actions = make(w, 1000);
    const result = actions.prepare(SCHEDULE, 'week', 'slot', cleanDraft(), t0, { idr: null, provider: 'local', model: 'test' });
    return !result.ok && result.code === 'UNKNOWN_PRICE' && actions.gate.spentIdr === 0 && actions.store.receipts.length === 0;
  } },
  // Receipts: the forger recomputes every hash, so only the structural rules can catch the change.
  { id: 'refusal_written_as_approved', layer: 'receipt', caught: (w, c) => forgedChain(c.doc, r => { r[3].action.status = 'logged_not_published'; }, 'KEY_REPLAYED', 4, w) },
  { id: 'held_written_as_approved', layer: 'receipt', caught: (w, c) => forgedChain(c.doc, r => { r[0].action.status = 'logged_not_published'; }, 'CHECK_OUTCOME_MISMATCH', 1, w) },
  { id: 'refusal_without_approval', layer: 'receipt', caught: (w, c) => forgedChain(c.doc, r => { r[1].approval = null; }, 'APPROVAL_MISSING', 2, w) },
];

export async function auditPeopleActions(weakening: PeopleAuditWeakening = {}): Promise<PeopleActionAuditResult> {
  const chain = await realChain();
  const clean = make({}, 0);
  const cleanSchedule = clean.prepare(SCHEDULE, 'week', 'slot', cleanDraft(), t0).ok;
  const cleanPay = make({}).prepare(PAY, 'week', 'slot', cleanDraft(), t0);
  const cleanPassed = cleanSchedule && !cleanPay.ok && cleanPay.code === 'IRREVERSIBLE_NEEDS_PASSKEY' && verifyReceiptExport(chain.text).ok;
  const caught: string[] = [];
  const survivors: string[] = [];
  for (const defect of peopleActionDefects) {
    let ok = false;
    try { ok = await defect.caught(weakening, chain); } catch { ok = false; }
    (ok ? caught : survivors).push(defect.id);
  }
  return { cleanPassed, total: peopleActionDefects.length, caught, survivors };
}
