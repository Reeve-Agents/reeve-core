import { hashOf } from "../hash";
import { contractHash, enabledTools, validateDepartmentContract, type DepartmentContract } from "../contract";
import type { CostGate } from "../cost-gate";
import { checkDraft, type CheckResult } from "./check";
import { makeDraft, type Writer } from "./make";
import { planWeek } from "./plan";
import type { ApprovalRecord, Outcome, Receipt, ReceiptStore } from "./receipts";
import type { Draft, MarketingInputs, Slot, WeekPlan } from "./types";

/*
 * The marketing loop, draft only:
 *   plan -> make -> check -> (one retry) -> owner approval -> log-only publish -> receipt
 * Nothing is posted anywhere. The publish step writes a line to a log and says so.
 */

export interface PublishRequest {
  idempotency_key: string;
  channel: "instagram";
  slot_id: string;
  text: string;
}

export interface Publisher {
  /** Must be a tool the contract lists and enables. */
  tool: string;
  publish(req: PublishRequest): Promise<{ status: "logged_not_published"; ref: string }>;
}

/** The only publisher in v0. It remembers what it was asked to do and sends nothing anywhere. */
export class LogPublisher implements Publisher {
  readonly tool = "log.publish_draft";
  readonly entries: PublishRequest[] = [];
  async publish(req: PublishRequest) {
    this.entries.push(req);
    return { status: "logged_not_published" as const, ref: `log-${this.entries.length}` };
  }
}

export interface OwnerView {
  slot: Slot;
  draft: Draft;
  check: CheckResult;
  artifact_hash: string;
}

export interface OwnerDecision {
  decision: "approve" | "reject";
  note?: string;
}

export interface LoopOptions {
  inputs: MarketingInputs;
  week_start: string;
  contract: DepartmentContract;
  writer: Writer;
  gate: CostGate;
  /** The owner sees the checked draft and decides. */
  ownerDecide: (view: OwnerView) => Promise<OwnerDecision> | OwnerDecision;
  publisher: Publisher;
  store: ReceiptStore;
  /** The pause-all switch. Read before every item, so flipping it mid-run stops the rest. */
  controls: { paused: boolean };
  now?: () => string;
}

export type ItemStatus = Outcome | "duplicate_skipped" | "paused";

export interface ItemResult {
  slot_id: string;
  status: ItemStatus;
  draft: Draft | null;
  check: CheckResult | null;
  receipt: Receipt | null;
}

export interface LoopResult {
  plan: WeekPlan;
  items: ItemResult[];
  cost_idr: number;
  model_calls: number;
}

export function artifactHash(draft: Pick<Draft, "slot_id" | "text">, channel: string): string {
  return hashOf({ channel, slot_id: draft.slot_id, text: draft.text });
}

/** A draft that failed the check can never be put in front of the owner for approval. */
export function requestApproval(draft: Draft, check: CheckResult, contract: DepartmentContract, channel: string, decision: OwnerDecision, at: string): ApprovalRecord {
  if (!check.passed) throw new Error(`CHECK_FAILED: ${check.issues.map((i) => i.rule).join(", ")}`);
  return {
    decision: decision.decision,
    artifact_hash: artifactHash(draft, channel),
    contract_hash: contractHash(contract),
    method: "demo-stub-no-passkey",
    approver_role: contract.owner_role,
    at,
  };
}

/** The approval covers exactly one text and one contract. An edit after approval voids it. */
export function verifyApproval(draft: Draft, approval: ApprovalRecord, contract: DepartmentContract, channel: string): void {
  if (approval.decision !== "approve") throw new Error("APPROVAL_NOT_GRANTED");
  if (approval.artifact_hash !== artifactHash(draft, channel)) throw new Error("APPROVAL_MISMATCH: the draft changed after approval");
  if (approval.contract_hash !== contractHash(contract)) throw new Error("APPROVAL_MISMATCH: the contract changed after approval");
}

export async function runMarketingLoop(o: LoopOptions): Promise<LoopResult> {
  const now = o.now ?? (() => new Date().toISOString());
  const issues = validateDepartmentContract(o.contract);
  if (issues.length > 0) throw new Error(`CONTRACT_INVALID: ${issues.map((i) => i.code).join(", ")}`);
  const tool = enabledTools(o.contract).find((t) => t.id === o.publisher.tool);
  if (!tool) throw new Error(`TOOL_NOT_IN_CONTRACT: ${o.publisher.tool} is not an enabled tool of ${o.contract.id}`);

  const cHash = contractHash(o.contract);
  const plan = planWeek(o.inputs, o.week_start);
  const items: ItemResult[] = [];
  let cost = 0;
  let calls = 0;

  for (const slot of plan.slots) {
    if (o.controls.paused) {
      o.gate.pause();
      items.push({ slot_id: slot.id, status: "paused", draft: null, check: null, receipt: null });
      continue;
    }

    // MAKE, then CHECK. One retry with the issues as feedback; after that the draft is held.
    let made = await makeDraft(slot, o.inputs, { writer: o.writer, gate: o.gate, attempt: 1 });
    let check = checkDraft(made.draft.text, slot, o.inputs);
    cost += made.usage.cost_idr;
    calls += made.usage.calls;
    let fallback = made.fallback ?? null;
    if (!check.passed) {
      made = await makeDraft(slot, o.inputs, { writer: o.writer, gate: o.gate, attempt: 2, feedback: check.issues });
      check = checkDraft(made.draft.text, slot, o.inputs);
      cost += made.usage.cost_idr;
      calls += made.usage.calls;
      fallback = made.fallback ?? fallback;
    }
    const draft = made.draft;
    const aHash = artifactHash(draft, slot.channel);
    const parts: Record<string, string> = { business_id: o.inputs.business.id, slot_id: slot.id, artifact_hash: aHash };
    const key = hashOf({ tool: tool.id, parts: o.contract.idempotency.key_parts.map((p) => [p, parts[p] ?? ""]) });

    // A repeat of the same action returns the receipt that exists. Nothing is made twice.
    const existing = o.store.byKey(key);
    if (existing) {
      items.push({ slot_id: slot.id, status: "duplicate_skipped", draft, check, receipt: existing });
      continue;
    }

    const base = {
      idempotency_key: key,
      business_id: o.inputs.business.id,
      week_start: o.week_start,
      slot_id: slot.id,
      input_hash: plan.input_hash,
      contract_hash: cHash,
      artifact_hash: aHash,
      writer: draft.writer,
      check: { passed: check.passed, rules_run: check.rules_run.length, issue_rules: [...new Set(check.issues.map((i) => i.rule))] },
      usage: { calls: made.usage.calls, input_tokens: made.usage.input_tokens, output_tokens: made.usage.output_tokens, cost_idr: made.usage.cost_idr, fallback },
      at: now(),
    };

    if (!check.passed) {
      const receipt = o.store.append({ ...base, approval: null, action: { tool: tool.id, status: "held_check_failed", detail: "the check failed twice; held for the owner, not approvable" } });
      items.push({ slot_id: slot.id, status: "held_check_failed", draft, check, receipt });
      continue;
    }

    const decision = await o.ownerDecide({ slot, draft, check, artifact_hash: aHash });
    const approval = requestApproval(draft, check, o.contract, slot.channel, decision, now());
    if (approval.decision === "reject") {
      const receipt = o.store.append({ ...base, approval, action: { tool: tool.id, status: "owner_rejected", detail: decision.note ?? "rejected by the owner" } });
      items.push({ slot_id: slot.id, status: "owner_rejected", draft, check, receipt });
      continue;
    }

    verifyApproval(draft, approval, o.contract, slot.channel);
    if (o.controls.paused) {
      items.push({ slot_id: slot.id, status: "paused", draft, check, receipt: null });
      continue;
    }
    let status: Outcome;
    let detail: string;
    try {
      const r = await o.publisher.publish({ idempotency_key: key, channel: slot.channel, slot_id: slot.id, text: draft.text });
      status = r.status;
      detail = `${r.ref}: written to the log only, nothing was posted`;
    } catch (e) {
      // The outcome is unclear. Report it and stop; the same key is never retried automatically.
      status = "uncertain";
      detail = `publisher failed: ${e instanceof Error ? e.message : String(e)}; the outcome is unknown`;
    }
    const receipt = o.store.append({ ...base, approval, action: { tool: tool.id, status, detail } });
    items.push({ slot_id: slot.id, status, draft, check, receipt });
  }

  return { plan, items, cost_idr: cost, model_calls: calls };
}
