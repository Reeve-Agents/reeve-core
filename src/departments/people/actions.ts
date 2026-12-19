import { CostGate, type CostEstimate } from '../cost-gate';
import { ActionGuard, bindingOf, type ActionApproval, type ActionRequest } from '../action-approval';
import { contractHash } from '../contract';
import { hashOf } from '../hash';
import { ReceiptStore, type ApprovalRecord, type Outcome } from '../marketing/receipts';
import { checkToolPin, type ToolDefinition } from '../pinning';
import { peopleContract, peopleToolDefinitions, approvePayDefinition } from './contract';

interface Ticket { req: ActionRequest; bound: ActionApproval; approval: ApprovalRecord; week: string; slot: string }
export type PrepareResult = { ok: true; ticket: string } | { ok: false; code: string };
/** In-memory demo only. No network, real passkey, or payment connector. */
export class PeopleActions {
  readonly log: ActionRequest[] = [];
  readonly store: ReceiptStore;
  private readonly guard: ActionGuard;
  private readonly tickets = new Map<string, Ticket>();
  constructor(readonly gate: CostGate = new CostGate({ owner: 'owner', department: 'people', task: 'demo', cap_per_run_idr: 0, max_calls_per_run: 100 }), store: ReceiptStore = new ReceiptStore()) {
    this.store = store;
    this.guard = ActionGuard.fromReceipts(store.receipts);
  }
  /** The owner's decision is a demo stub, not a passkey or identity proof. */
  prepare(tool: string, week: string, slot: string, args: unknown, now: string, estimate: CostEstimate = { idr: 0, provider: 'local', model: 'deterministic' }): PrepareResult {
    if (!week.trim() || !slot.trim()) return { ok: false, code: 'MISSING_ACTION_SCOPE' };
    if (tool === approvePayDefinition.name) return { ok: false, code: 'IRREVERSIBLE_NEEDS_PASSKEY' };
    if (!peopleContract.connectors.flatMap(c => c.tools).some(t => t.id === tool && t.enabled && t.mode === 'write')) return { ok: false, code: 'TOOL_NOT_ENABLED' };
    const cost = this.gate.authorize(estimate);
    if (!cost.allowed) return { ok: false, code: cost.reason };
    const req = { tool, args: structuredClone(args), idempotency_key: hashOf({ tool, week_start: week, slot_id: slot, contract_hash: contractHash(peopleContract) }) };
    const bound = this.guard.grant(peopleContract, req, 'approve', now);
    const artifact = hashOf(req.args);
    const approval: ApprovalRecord = { decision: 'approve', artifact_hash: artifact, contract_hash: contractHash(peopleContract), method: 'demo-stub-no-passkey', approver_role: peopleContract.owner_role, at: now, action: bindingOf(bound) };
    this.tickets.set(bound.action_hash, { req, bound, approval, week, slot });
    return { ok: true, ticket: bound.action_hash };
  }
  async run(ticket: string, now: string, attemptedArgs?: unknown, definitions: readonly ToolDefinition[] = peopleToolDefinitions) {
    const item = this.tickets.get(ticket);
    if (!item) return { status: 'refused' as const, code: 'NOT_GRANTED' };
    const req = { ...item.req, args: attemptedArgs === undefined ? item.req.args : attemptedArgs };
    const artifact = hashOf(item.req.args);
    const append = (status: Outcome, detail: string) => this.store.append({ idempotency_key: item.req.idempotency_key, business_id: 'synthetic', week_start: item.week, slot_id: item.slot, input_hash: artifact, contract_hash: contractHash(peopleContract), artifact_hash: artifact, writer: 'deterministic', check: { passed: true, rules_run: 0, issue_rules: [] }, approval: item.approval, action: { tool: item.req.tool, status, detail }, usage: { calls: 0, input_tokens: 0, output_tokens: 0, cost_idr: 0, fallback: null }, at: now });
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
