/*
 * Cost gate (SPK-01). The gate decides BEFORE a paid call. A call whose price is unknown is refused,
 * a call that would pass the cap is refused, and every allowed call is recorded with owner,
 * department, task and provider so the cost per run can be measured.
 */

export interface CostEstimate {
  /** Price in rupiah for this call, or null when the price is unknown. */
  idr: number | null;
  provider: string;
  model: string;
}

export interface CostRecord {
  owner: string;
  department: string;
  task: string;
  provider: string;
  model: string;
  idr: number;
}

export type GateDecision = { allowed: true; spent_after_idr: number } | { allowed: false; reason: "UNKNOWN_PRICE" | "CAP_EXCEEDED" | "CALL_LIMIT" | "PAUSED"; detail: string };

export interface CostGateOptions {
  owner: string;
  department: string;
  task: string;
  cap_per_run_idr: number;
  max_calls_per_run: number;
}

export class CostGate {
  private spent = 0;
  private calls = 0;
  private paused = false;
  readonly records: CostRecord[] = [];
  readonly refusals: Array<{ reason: string; detail: string }> = [];

  constructor(private readonly opt: CostGateOptions) {}

  get spentIdr(): number {
    return this.spent;
  }
  get callCount(): number {
    return this.calls;
  }

  pause(): void {
    this.paused = true;
  }

  /** Ask before the call. Records the spend only when the answer is yes. */
  authorize(estimate: CostEstimate): GateDecision {
    const refuse = (reason: Extract<GateDecision, { allowed: false }>["reason"], detail: string): GateDecision => {
      this.refusals.push({ reason, detail });
      return { allowed: false, reason, detail };
    };
    if (this.paused) return refuse("PAUSED", "the department is paused");
    if (estimate.idr === null || !Number.isFinite(estimate.idr) || estimate.idr < 0) return refuse("UNKNOWN_PRICE", `no known price for ${estimate.provider}/${estimate.model}`);
    if (this.calls >= this.opt.max_calls_per_run) return refuse("CALL_LIMIT", `limit of ${this.opt.max_calls_per_run} calls per run reached`);
    if (this.spent + estimate.idr > this.opt.cap_per_run_idr) return refuse("CAP_EXCEEDED", `Rp${this.spent + estimate.idr} would pass the cap of Rp${this.opt.cap_per_run_idr}`);
    this.spent += estimate.idr;
    this.calls += 1;
    this.records.push({ owner: this.opt.owner, department: this.opt.department, task: this.opt.task, provider: estimate.provider, model: estimate.model, idr: estimate.idr });
    return { allowed: true, spent_after_idr: this.spent };
  }
}
