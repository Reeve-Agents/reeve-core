import { hashOf } from "./hash";
import { contractHash, type DepartmentContract, type DepartmentTool } from "./contract";

/*
 * Approval bound to the exact action. For every write or irreversible action the owner's yes is
 * bound to one hash of: the contract hash, the tool, the canonical arguments, the idempotency key
 * and the expiry. Change one argument, wait too long, reuse the key for other arguments, or replay
 * after success, and the action is refused with a code and a reason.
 *
 * What this is NOT: a signature. The approval method is still "demo-stub-no-passkey". The guard
 * accepts only approvals it issued itself in this process, so a forged record with a recomputed
 * hash is refused, but nothing here proves a human clicked. A real passkey (WebAuthn) is Hans's
 * to build; until then an irreversible tool is refused outright.
 */

export const DEFAULT_APPROVAL_TTL_MS = 15 * 60 * 1000;
/** No approval may live longer than this, whatever a record claims. */
export const MAX_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

export type GuardCode =
  | "NOT_GRANTED"
  | "TOOL_NOT_IN_CONTRACT"
  | "TOOL_NOT_ENABLED"
  | "NOT_A_WRITE"
  | "IRREVERSIBLE_NEEDS_PASSKEY"
  | "METHOD_UNKNOWN"
  | "TOOL_MISMATCH"
  | "CONTRACT_CHANGED"
  | "ARGS_CHANGED"
  | "KEY_CHANGED"
  | "APPROVAL_TAMPERED"
  | "TTL_INVALID"
  | "TTL_TOO_LONG"
  | "EXPIRED"
  | "APPROVAL_NOT_ISSUED"
  | "KEY_REUSED_WITH_DIFFERENT_ARGS"
  | "REPLAY_AFTER_SUCCESS"
  | "RETRY_AFTER_UNCERTAIN"
  | "ALREADY_EXECUTING";

export interface ActionRequest {
  tool: string;
  args: unknown;
  idempotency_key: string;
}

export interface ActionApproval {
  decision: "approve" | "reject";
  tool: string;
  idempotency_key: string;
  args_hash: string;
  contract_hash: string;
  issued_at: string;
  expires_at: string;
  /** hash of (contract hash, tool, canonical arguments, idempotency key, expiry) */
  action_hash: string;
  /** Honest label: no passkey exists yet. */
  method: "demo-stub-no-passkey";
  approver_role: string;
}

/** What a receipt keeps of an approval: hashes only, never the arguments. */
export interface ActionBinding {
  tool: string;
  args_hash: string;
  idempotency_key: string;
  contract_hash: string;
  issued_at: string;
  expires_at: string;
  action_hash: string;
}

export function actionHashOf(p: { contract_hash: string; tool: string; args: unknown; idempotency_key: string; expires_at: string }): string {
  return hashOf({ contract_hash: p.contract_hash, tool: p.tool, args: p.args, idempotency_key: p.idempotency_key, expires_at: p.expires_at });
}

export function bindingOf(a: ActionApproval): ActionBinding {
  return { tool: a.tool, args_hash: a.args_hash, idempotency_key: a.idempotency_key, contract_hash: a.contract_hash, issued_at: a.issued_at, expires_at: a.expires_at, action_hash: a.action_hash };
}

export type GuardVerdict = { ok: true } | { ok: false; code: GuardCode; detail: string };
export type RunResult<T> =
  | { status: "refused"; code: GuardCode; detail: string }
  | { status: "done"; result: T }
  /** The tool threw. The outcome is unknown, so the key is closed and never retried automatically. */
  | { status: "uncertain"; error: string };

type KeyState = "executing" | "succeeded" | "uncertain";

export interface GuardOptions {
  /** Switch refusals off. Only for the planted-defect audit, to prove a weakened guard shows survivors. */
  disable?: GuardCode[];
}

export function findTool(contract: DepartmentContract, id: string): DepartmentTool | undefined {
  return contract.connectors.flatMap((k) => k.tools).find((t) => t.id === id);
}

/** Receipt-shaped input for rebuilding the key ledger after a restart. */
export interface LedgerSeed {
  action: { status: string };
  approval: { action?: ActionBinding } | null;
}

export class ActionGuard {
  private readonly issued = new Set<string>();
  private readonly ledger = new Map<string, { args_hash: string; state: KeyState }>();
  private readonly off: Set<GuardCode>;

  constructor(opt: GuardOptions = {}) {
    this.off = new Set(opt.disable ?? []);
  }

  /** Closed keys come back from the receipt chain: a success or an unknown outcome is never repeated. */
  static fromReceipts(receipts: readonly LedgerSeed[], opt: GuardOptions = {}): ActionGuard {
    const g = new ActionGuard(opt);
    for (const r of receipts) {
      const b = r.approval?.action;
      if (!b) continue;
      if (r.action.status === "logged_not_published") g.ledger.set(b.idempotency_key, { args_hash: b.args_hash, state: "succeeded" });
      else if (r.action.status === "uncertain") g.ledger.set(b.idempotency_key, { args_hash: b.args_hash, state: "uncertain" });
    }
    return g;
  }

  keyState(key: string): KeyState | undefined {
    return this.ledger.get(key)?.state;
  }

  /** Owner decision to approval. The guard remembers what it issued; a record it did not issue is refused later. */
  grant(contract: DepartmentContract, req: ActionRequest, decision: "approve" | "reject", nowIso: string, ttlMs: number = DEFAULT_APPROVAL_TTL_MS): ActionApproval {
    const tool = findTool(contract, req.tool);
    if (!tool) throw new Error(`TOOL_NOT_IN_CONTRACT: ${req.tool}`);
    if (tool.mode === "read") throw new Error(`NOT_A_WRITE: ${req.tool} is a read tool and needs no approval`);
    if (req.idempotency_key.trim() === "") throw new Error("KEY_CHANGED: an approval needs an idempotency key");
    const issued = Date.parse(nowIso);
    if (!Number.isFinite(issued)) throw new Error("TTL_INVALID: the time is not a valid date");
    if (!(ttlMs > 0) || ttlMs > MAX_APPROVAL_TTL_MS) throw new Error(`TTL_INVALID: the lifetime must be above 0 and at most ${MAX_APPROVAL_TTL_MS} ms`);
    const cHash = contractHash(contract);
    const expires_at = new Date(issued + ttlMs).toISOString();
    const approval: ActionApproval = {
      decision,
      tool: req.tool,
      idempotency_key: req.idempotency_key,
      args_hash: hashOf(req.args),
      contract_hash: cHash,
      issued_at: new Date(issued).toISOString(),
      expires_at,
      action_hash: actionHashOf({ contract_hash: cHash, tool: req.tool, args: req.args, idempotency_key: req.idempotency_key, expires_at }),
      method: "demo-stub-no-passkey",
      approver_role: contract.owner_role,
    };
    this.issued.add(approval.action_hash);
    return approval;
  }

  /** Decide whether this exact action may run now. Reads the key ledger, changes nothing. */
  verify(contract: DepartmentContract, req: ActionRequest, approval: ActionApproval, nowIso: string): GuardVerdict {
    const bad = (code: GuardCode, detail: string): GuardVerdict | null => (this.off.has(code) ? null : { ok: false, code, detail });
    const checks: Array<() => GuardVerdict | null> = [
      () => (approval.decision !== "approve" ? bad("NOT_GRANTED", "the owner did not approve") : null),
      () => (findTool(contract, req.tool) ? null : bad("TOOL_NOT_IN_CONTRACT", `${req.tool} is not a tool of ${contract.id}`)),
      () => (findTool(contract, req.tool)?.enabled ? null : bad("TOOL_NOT_ENABLED", `${req.tool} is not enabled`)),
      () => (findTool(contract, req.tool)?.mode === "read" ? bad("NOT_A_WRITE", `${req.tool} is a read tool; this guard is for writes`) : null),
      () => {
        const t = findTool(contract, req.tool);
        return t && (t.mode === "irreversible" || t.approval === "passkey") ? bad("IRREVERSIBLE_NEEDS_PASSKEY", `${req.tool} needs a passkey and only the demo stub exists`) : null;
      },
      () => ((approval.method as string) !== "demo-stub-no-passkey" ? bad("METHOD_UNKNOWN", `approval method ${String(approval.method)} is not supported`) : null),
      () => (approval.tool !== req.tool ? bad("TOOL_MISMATCH", `approved for ${approval.tool}, asked to run ${req.tool}`) : null),
      () => (approval.contract_hash !== contractHash(contract) ? bad("CONTRACT_CHANGED", "the contract changed after approval") : null),
      () => (approval.args_hash !== hashOf(req.args) ? bad("ARGS_CHANGED", "the arguments differ from the ones the owner approved") : null),
      () => (approval.idempotency_key !== req.idempotency_key ? bad("KEY_CHANGED", "the idempotency key differs from the approved one") : null),
      () => {
        const again = actionHashOf({ contract_hash: approval.contract_hash, tool: approval.tool, args: req.args, idempotency_key: approval.idempotency_key, expires_at: approval.expires_at });
        return again !== approval.action_hash ? bad("APPROVAL_TAMPERED", "the approval record was edited after it was issued") : null;
      },
      () => {
        const issued = Date.parse(approval.issued_at);
        const expires = Date.parse(approval.expires_at);
        if (!Number.isFinite(issued) || !Number.isFinite(expires) || expires <= issued) return bad("TTL_INVALID", "the approval has no valid lifetime");
        return expires - issued > MAX_APPROVAL_TTL_MS ? bad("TTL_TOO_LONG", "the approval lives longer than the maximum") : null;
      },
      () => {
        const now = Date.parse(nowIso);
        if (!Number.isFinite(now)) return bad("TTL_INVALID", "the current time is not a valid date");
        return now >= Date.parse(approval.expires_at) ? bad("EXPIRED", `the approval expired at ${approval.expires_at}`) : null;
      },
      () => (this.issued.has(approval.action_hash) ? null : bad("APPROVAL_NOT_ISSUED", "this guard never issued that approval")),
      () => {
        const seen = this.ledger.get(req.idempotency_key);
        if (!seen) return null;
        if (seen.args_hash !== hashOf(req.args)) return bad("KEY_REUSED_WITH_DIFFERENT_ARGS", "the idempotency key was used before for other arguments");
        if (seen.state === "succeeded") return bad("REPLAY_AFTER_SUCCESS", "this action already succeeded");
        if (seen.state === "uncertain") return bad("RETRY_AFTER_UNCERTAIN", "the last attempt has an unknown outcome; report it, do not retry");
        return bad("ALREADY_EXECUTING", "this action is running right now");
      },
    ];
    for (const check of checks) {
      const v = check();
      if (v) return v;
    }
    return { ok: true };
  }

  /** Verify, close the key, run the tool, record the outcome. The key is closed before the call, so a double click cannot run twice. */
  async run<T>(contract: DepartmentContract, req: ActionRequest, approval: ActionApproval, nowIso: string, fn: () => Promise<T>): Promise<RunResult<T>> {
    const v = this.verify(contract, req, approval, nowIso);
    if (!v.ok) return { status: "refused", code: v.code, detail: v.detail };
    const args_hash = hashOf(req.args);
    this.ledger.set(req.idempotency_key, { args_hash, state: "executing" });
    try {
      const result = await fn();
      this.ledger.set(req.idempotency_key, { args_hash, state: "succeeded" });
      return { status: "done", result };
    } catch (e) {
      this.ledger.set(req.idempotency_key, { args_hash, state: "uncertain" });
      return { status: "uncertain", error: e instanceof Error ? e.message : String(e) };
    }
  }
}
