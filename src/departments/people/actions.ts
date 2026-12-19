import { ActionGuard, type ActionApproval, type ActionRequest } from '../action-approval';
import { checkToolPin, type ToolDefinition } from '../pinning';
import { peopleContract, peopleToolDefinitions } from './contract';

/** Demo-only operator. There is no external publisher or pay connector. */
export class PeopleActions {
  readonly log: ActionRequest[] = [];
  constructor(readonly guard: ActionGuard = new ActionGuard()) {}

  async run(request: ActionRequest, approval: ActionApproval, now: string, definitions: readonly ToolDefinition[] = peopleToolDefinitions) {
    const pin = checkToolPin(peopleContract, request.tool, definitions);
    if (!pin.ok) return { status: 'refused' as const, code: pin.code, detail: pin.detail };
    return this.guard.run(peopleContract, request, approval, now, async () => {
      // Store a copy so later caller mutations cannot change the local record.
      this.log.push(structuredClone(request));
      return { status: 'logged_only' as const };
    });
  }
}
