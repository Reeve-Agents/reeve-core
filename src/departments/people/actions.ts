import { CostGate, type CostEstimate } from '../cost-gate';
import { ActionGuard, bindingOf, type ActionApproval, type ActionRequest, type GuardOptions } from '../action-approval';
import { contractHash } from '../contract';
import { hashOf } from '../hash';
import { ReceiptStore, type ApprovalRecord, type Outcome, type Receipt } from '../marketing/receipts';
import { checkToolPin, type ToolDefinition } from '../pinning';
import { peopleContract, peopleToolDefinitions, approvePayDefinition, publishScheduleDefinition } from './contract';
import { checkDraft, checkScheduleLimits, makePayDraft, type Attendance, type PayDraft, type Person, type Policy, type ScheduleLimits, type Shift } from './draft';

/** Everything the checker reads. The action arguments are derived from it, so what is checked is what is approved. */
export interface PeopleDraftInput { people: Person[]; shifts: Shift[]; attendance: Attendance[]; pay: PayDraft[]; policy: Policy; limits?: ScheduleLimits; previous?: Shift[] }
export interface PeopleCheck { passed: boolean; rules_run: number; issue_rules: string[] }
/** Six draft rules, plus three cross-week rules when limits are supplied. A checker error fails closed. */
export function checkPeopleDraft(draft: PeopleDraftInput, skipRules: readonly string[] = []): PeopleCheck {
  try {
    makePayDraft(draft.people, draft.attendance, draft.policy); // throws on unknown people or invalid attendance, so the check fails closed
    const found: string[] = checkDraft(draft.people, draft.shifts, draft.attendance, draft.pay, draft.policy);
    if (draft.limits) found.push(...checkScheduleLimits(draft.shifts, draft.previous ?? [], draft.limits));
    const issues = [...new Set(found)].filter(rule => !skipRules.includes(rule)).sort();
    return { passed: issues.length === 0, rules_run: draft.limits ? 9 : 6, issue_rules: issues };
  } catch {
    return { passed: false, rules_run: 0, issue_rules: ['checker_error'] };
  }
}
function argsOf(tool: string, draft: PeopleDraftInput): unknown {
  return tool === approvePayDefinition.name ? { draft: draft.pay } : { schedule: draft.shifts };
}

interface Ticket { req: ActionRequest; bound: ActionApproval; approval: ApprovalRecord; week: string; slot: string; check: PeopleCheck; input_hash: string }
/** Test only: weaken a part on purpose, to show that the planted-defect audit then reports survivors. */
export interface PeopleActionsOptions { guard?: GuardOptions; skipRules?: readonly string[] }
export type PrepareResult = { ok: true; ticket: string } | { ok: false; code: 'CHECK_FAILED'; issues: string[]; receipt: Receipt } | { ok: false; code: string };
/** In-memory demo only. No network, real passkey, or payment connector. */
export class PeopleActions {
  readonly log: ActionRequest[] = [];
  readonly store: ReceiptStore;
  private readonly guard: ActionGuard;
  private readonly tickets = new Map<string, Ticket>();
  constructor(readonly gate: CostGate = new CostGate({ owner: 'owner', department: 'people', task: 'demo', cap_per_run_idr: 0, max_calls_per_run: 100 }), store: ReceiptStore = new ReceiptStore(), private readonly options: PeopleActionsOptions = {}) {
    this.store = store;
    this.guard = ActionGuard.fromReceipts(store.receipts, options.guard);
  }
  /** The owner's decision is a demo stub, not a passkey or identity proof. */
  prepare(tool: string, week: string, slot: string, draft: PeopleDraftInput, now: string, estimate: CostEstimate = { idr: 0, provider: 'local', model: 'deterministic' }): PrepareResult {
    if (!week.trim() || !slot.trim()) return { ok: false, code: 'MISSING_ACTION_SCOPE' };
    if (!peopleContract.connectors.flatMap(c => c.tools).some(t => t.id === tool && t.enabled)) return { ok: false, code: 'TOOL_NOT_ENABLED' };
    const args = argsOf(tool, draft);
    const artifact = hashOf(args);
    const input_hash = hashOf({ ...draft, limits: draft.limits ?? null, previous: draft.previous ?? [] });
    // The checker runs before any grant. A failing draft is held with no approval and cannot be approved later.
    const check = checkPeopleDraft(draft, this.options.skipRules);
    if (!check.passed) {
      const key = hashOf({ tool, week_start: week, slot_id: slot, contract_hash: contractHash(peopleContract), artifact_hash: artifact, held: true });
      const receipt = this.store.byKey(key) ?? this.store.append({ idempotency_key: key, business_id: 'synthetic', week_start: week, slot_id: slot, input_hash, contract_hash: contractHash(peopleContract), artifact_hash: artifact, writer: 'deterministic', check, approval: null, action: { tool, status: 'held_check_failed', detail: 'the checker failed; held for the owner, not approvable' }, usage: { calls: 0, input_tokens: 0, output_tokens: 0, cost_idr: 0, fallback: null }, at: now });
      return { ok: false, code: 'CHECK_FAILED', issues: check.issue_rules, receipt };
    }
    if (tool === approvePayDefinition.name) return { ok: false, code: 'IRREVERSIBLE_NEEDS_PASSKEY' };
    if (tool !== publishScheduleDefinition.name) return { ok: false, code: 'TOOL_NOT_ENABLED' };
    const cost = this.gate.authorize(estimate);
    if (!cost.allowed) return { ok: false, code: cost.reason };
    const req = { tool, args: structuredClone(args), idempotency_key: hashOf({ tool, week_start: week, slot_id: slot, contract_hash: contractHash(peopleContract) }) };
    const bound = this.guard.grant(peopleContract, req, 'approve', now);
    const approval: ApprovalRecord = { decision: 'approve', artifact_hash: artifact, contract_hash: contractHash(peopleContract), method: 'demo-stub-no-passkey', approver_role: peopleContract.owner_role, at: now, action: bindingOf(bound) };
    this.tickets.set(bound.action_hash, { req, bound, approval, week, slot, check, input_hash });
    return { ok: true, ticket: bound.action_hash };
  }
  async run(ticket: string, now: string, attemptedArgs?: unknown, definitions: readonly ToolDefinition[] = peopleToolDefinitions) {
    const item = this.tickets.get(ticket);
    if (!item) return { status: 'refused' as const, code: 'NOT_GRANTED' };
    const req = { ...item.req, args: attemptedArgs === undefined ? item.req.args : attemptedArgs };
    const artifact = hashOf(item.req.args);
    const append = (status: Outcome, detail: string) => this.store.append({ idempotency_key: item.req.idempotency_key, business_id: 'synthetic', week_start: item.week, slot_id: item.slot, input_hash: item.input_hash, contract_hash: contractHash(peopleContract), artifact_hash: artifact, writer: 'deterministic', check: item.check, approval: item.approval, action: { tool: item.req.tool, status, detail }, usage: { calls: 0, input_tokens: 0, output_tokens: 0, cost_idr: 0, fallback: null }, at: now });
    const pin = checkToolPin(peopleContract, item.req.tool, definitions);
    if (!pin.ok) { append('refused_tool_drift', pin.code ?? 'TOOL_DRIFT'); return { status: 'refused' as const, code: pin.code }; }
    const result = await this.guard.run(peopleContract, req, item.bound, now, async () => {
      this.log.push(structuredClone(req));
      return { status: 'logged_only' as const };
    });
    if (result.status === 'refused') { append('refused_approval', result.code); return result; }
    append(result.status === 'done' ? 'logged_not_published' : 'uncertain', result.status);
    return result;
  }
}
