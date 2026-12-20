import type { ActionBinding } from "../action-approval";
import { sha256 } from "../hash";
import { GENESIS_HASH, receiptHashOf } from "../receipt-verifier";

/* Receipts: one hash-chained record per outcome. Anyone holding the chain can re-check it without the vendor. */

export type Outcome =
  | "logged_not_published"
  | "held_check_failed"
  | "owner_rejected"
  | "uncertain"
  /** The live tool definition no longer matches its pin. The tool was not called. */
  | "refused_tool_drift"
  /** The action guard refused the approval. The tool was not called. */
  | "refused_approval";

/** Outcomes where the tool was never called. They do not block a retry after the cause is fixed. */
export const REFUSED_OUTCOMES: readonly Outcome[] = ["refused_tool_drift", "refused_approval"];

export interface ApprovalRecord {
  decision: "approve" | "reject";
  artifact_hash: string;
  contract_hash: string;
  /** Honest label: no passkey exists yet, the owner click is a stand-in. */
  method: "demo-stub-no-passkey";
  approver_role: string;
  at: string;
  /** Hashes that bind the approval to one exact action (tool, arguments, key, expiry). */
  action?: ActionBinding;
}

export interface ReceiptBody {
  seq: number;
  prev_hash: string;
  idempotency_key: string;
  business_id: string;
  week_start: string;
  slot_id: string;
  input_hash: string;
  contract_hash: string;
  artifact_hash: string;
  writer: string;
  check: { passed: boolean; rules_run: number; issue_rules: string[] };
  approval: ApprovalRecord | null;
  action: { tool: string; status: Outcome; detail: string } ;
  usage: { calls: number; input_tokens: number; output_tokens: number; cost_idr: number; fallback: string | null };
  at: string;
}

export interface Receipt extends ReceiptBody {
  receipt_hash: string;
}

/*
 * The hash covers the PUBLIC form of a receipt: the free text (action.detail, usage.fallback) is replaced by
 * its sha256. A stored receipt keeps the text, an export drops it, and both hash the same. Editing the text
 * still breaks the chain, because the text hash would change.
 */
export interface PublicReceiptBody extends Omit<ReceiptBody, "action" | "usage"> {
  action: { tool: string; status: Outcome; detail_hash: string };
  usage: { calls: number; input_tokens: number; output_tokens: number; cost_idr: number; fallback_hash: string | null };
}

export interface PublicReceipt extends PublicReceiptBody {
  receipt_hash: string;
}

export function toPublicBody(b: ReceiptBody): PublicReceiptBody {
  const { action, usage, ...rest } = b;
  const { fallback, ...u } = usage;
  return {
    ...rest,
    action: { tool: action.tool, status: action.status, detail_hash: sha256(action.detail) },
    usage: { ...u, fallback_hash: fallback === null ? null : sha256(fallback) },
  };
}

export function receiptHash(b: ReceiptBody): string {
  return receiptHashOf(toPublicBody(b));
}

export const GENESIS = GENESIS_HASH;

export class ReceiptStore {
  readonly receipts: Receipt[] = [];

  get head(): string {
    return this.receipts[this.receipts.length - 1]?.receipt_hash ?? GENESIS;
  }

  /** The receipt that closed this key. A refusal closes nothing: the tool was not called, so a retry is allowed. */
  byKey(key: string): Receipt | undefined {
    return this.receipts.find((r) => r.idempotency_key === key && !REFUSED_OUTCOMES.includes(r.action.status));
  }

  refusals(): Receipt[] {
    return this.receipts.filter((r) => REFUSED_OUTCOMES.includes(r.action.status));
  }

  append(body: Omit<ReceiptBody, "seq" | "prev_hash">): Receipt {
    const full: ReceiptBody = { ...body, seq: this.receipts.length + 1, prev_hash: this.head };
    const receipt: Receipt = { ...full, receipt_hash: receiptHash(full) };
    this.receipts.push(receipt);
    return receipt;
  }
}

export interface ChainVerdict {
  ok: boolean;
  broken_at?: number;
  reason?: string;
}

/** Re-computes every hash. Any edited, removed or reordered receipt breaks the chain. */
export function verifyChain(receipts: readonly Receipt[]): ChainVerdict {
  let prev = GENESIS;
  for (const [i, r] of receipts.entries()) {
    const { receipt_hash, ...body } = r;
    if (r.seq !== i + 1) return { ok: false, broken_at: i + 1, reason: "SEQUENCE" };
    if (r.prev_hash !== prev) return { ok: false, broken_at: i + 1, reason: "PREV_HASH" };
    if (receiptHash(body) !== receipt_hash) return { ok: false, broken_at: i + 1, reason: "CONTENT" };
    prev = receipt_hash;
  }
  return { ok: true };
}
