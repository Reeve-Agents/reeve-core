import { CostGate, type CostEstimate } from '../cost-gate';
import { ActionGuard, type ActionApproval, type ActionRequest } from '../action-approval';
import { checkToolPin, type ToolDefinition } from '../pinning';
import { peopleContract, peopleToolDefinitions } from './contract';

/** Demo-only operator. There is no external publisher or pay connector. */
export class PeopleActions {
  readonly log: ActionRequest[] = [];
  constructor(readonly guard: ActionGuard = new ActionGuard(), readonly gate: CostGate = new CostGate({ owner: 'owner', department: 'people', task: 'demo', cap_per_run_idr: 0, max_calls_per_run: 100 })) {}

  async run(request: ActionRequest, approval: ActionApproval, now: string, definitions: readonly ToolDefinition[] = peopleToolDefinitions, estimate: CostEstimate = { idr: 0, provider: 'local', model: 'deterministic' }) {
    const pin = checkToolPin(peopleContract, request.tool, definitions);
    if (!pin.ok) return { status: 'refused' as const, code: pin.code, detail: pin.detail };
    const verdict = this.guard.verify(peopleContract, request, approval, now);
    if (!verdict.ok) return { status: 'refused' as const, code: verdict.code, detail: verdict.detail };
    const cost = this.gate.authorize(estimate);
    if (!cost.allowed) return { status: 'refused' as const, code: cost.reason, detail: cost.detail };
    return this.guard.run(peopleContract, request, approval, now, async () => {
      // Store a copy so later caller mutations cannot change the local record.
      this.log.push(structuredClone(request));
      return { status: 'logged_only' as const };
    });
  }
}
