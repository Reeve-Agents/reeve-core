import { z } from "zod";
import { hashOf } from "./hash";

/*
 * Department contract (REV-08, SPK-01). A department of agents is allowed to work only inside a
 * written contract: one goal, named inputs and outputs, who makes, checks, runs and approves,
 * which connector tools it may call (read and write kept apart), which model and how much money,
 * and what evidence every action must leave behind.
 *
 * The contract is data, and validateDepartmentContract() is plain code: the same contract always
 * gives the same list of issues. It does not run a department. It decides whether a department is
 * allowed to be switched on. Pack contracts (src/packs/contract.ts) describe an SOP domain; this
 * one describes a team of agents. They are separate on purpose.
 */

/** Unknown data stays visible instead of being guessed (project convention). */
export const AWAITING = /^\[AWAITING (DATA|DECISION): .+\]$/;
const MoneyOrAwaiting = z.union([z.number().int().min(0), z.string().regex(AWAITING)]);

export const ToolMode = z.enum(["read", "write", "irreversible"]);
export type ToolMode = z.infer<typeof ToolMode>;
const Sha256 = z.string().regex(/^[a-f0-9]{64}$/, "a sha-256 hash in lowercase hex");
export const ApprovalLevel = z.enum(["none", "owner_ask", "passkey"]);
export const ConnectorStatus = z.enum(["exists", "stub", "new"]);

export const DepartmentTool = z.object({
  id: z.string().min(1).describe("connector.tool, for example sheets.read_rows"),
  mode: ToolMode,
  /** An internal write only touches Reeve's own records (receipts, logs); an external one reaches a person or a platform. */
  effect: z.enum(["none", "internal", "external"]),
  scopes: z.array(z.string()),
  approval: ApprovalLevel,
  enabled: z.boolean().describe("A tool that is listed but not enabled can never be called"),
  idempotency_key: z.array(z.string()).describe("Fields that make one action unique, empty for reads"),
  /** Hash of the tool definition the owner reviewed (name, description, input schema, mode, scopes). See pinning.ts. */
  definition_hash: Sha256.optional(),
  /** Hashes of two parts of that definition, only so a refusal can say which part drifted. */
  definition_parts: z.object({ description_hash: Sha256, input_schema_hash: Sha256 }).optional(),
});
export type DepartmentTool = z.infer<typeof DepartmentTool>;

export const DepartmentConnector = z.object({
  id: z.string().min(1),
  /** exists: works today. stub: log only or mock. new: not built. Never shown as live while stub or new. */
  status: ConnectorStatus,
  revocable: z.boolean(),
  tools: z.array(DepartmentTool),
});
export type DepartmentConnector = z.infer<typeof DepartmentConnector>;

export const DepartmentAgent = z.object({
  id: z.string().min(1),
  role: z.enum(["worker", "validator", "operator", "owner", "meko"]),
  kind: z.enum(["model", "code", "human"]),
  /** Model tier only for kind "model". */
  model: z.string().optional(),
  makes: z.boolean(),
  checks: z.boolean(),
  runs: z.boolean(),
  approves: z.boolean(),
});
export type DepartmentAgent = z.infer<typeof DepartmentAgent>;

export const EvidenceItem = z.enum(["input_refs", "validator_result", "owner_approval", "receipt", "ledger_number", "trace_hash", "usage_cost"]);

export const DepartmentContract = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1),
  status: z.enum(["draft", "active", "stopped"]),
  /** A role name, never a person. */
  owner_role: z.string().min(1),
  goal: z.string().min(1),
  inputs: z.array(z.object({ id: z.string(), source: z.string(), description: z.string() })).min(1),
  forbidden_inputs: z.array(z.string()),
  outputs: z.array(z.object({ id: z.string(), kind: z.enum(["draft", "action", "receipt"]), destination: z.string(), format: z.string() })).min(1),
  agents: z.array(DepartmentAgent).min(1),
  connectors: z.array(DepartmentConnector),
  permissions: z.object({
    /** draft_only: nothing leaves Reeve. approved_only: owner approval per artifact. earned: owner-set policy, not built. */
    autonomy: z.enum(["draft_only", "approved_only", "earned"]),
    denied: z.array(z.string()),
    egress_hosts: z.array(z.string()),
    /** One switch that stops every write of the department at once. */
    pause_all: z.boolean(),
  }),
  model_limits: z.object({
    allowed_models: z.array(z.string()),
    max_calls_per_run: z.number().int().min(0),
    max_input_tokens_per_call: z.number().int().min(0),
    max_output_tokens_per_call: z.number().int().min(0),
  }),
  cost_gate: z.object({
    currency: z.literal("IDR"),
    cap_per_run_idr: MoneyOrAwaiting,
    cap_per_period_idr: MoneyOrAwaiting,
    period: z.enum(["day", "week", "month"]),
    /** The gate decides before the call, never after. */
    on_exceed: z.literal("refuse_before_call"),
    /** Unknown price means refuse. */
    on_unknown_price: z.literal("refuse"),
    approver: z.string(),
  }),
  approval_gate: z.object({
    required_for: z.array(z.string()),
    /** What the approval is bound to; both must be present so an edit after approval voids it. */
    bound_to: z.array(z.enum(["artifact_hash", "contract_hash", "args_hash", "action_hash"])),
    approver: z.string(),
  }),
  idempotency: z.object({ key_parts: z.array(z.string()), uncertain_outcome: z.enum(["report_and_stop", "retry"]) }),
  evidence: z.array(EvidenceItem),
  fallback: z.array(z.object({ when: z.string(), then: z.string() })),
  kpis: z.array(z.object({ id: z.string(), measured_from: z.string() })),
});
export type DepartmentContract = z.infer<typeof DepartmentContract>;

export type IssueKind = "schema" | "permission" | "approval" | "cost" | "separation" | "evidence" | "privacy" | "honesty";

export interface ContractIssue {
  code: string;
  kind: IssueKind;
  message: string;
}

const WRITE_WORDS = /(write|send|post|publish|modify|delete|update|create|manage|full)/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const SECRET = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|xox[bp]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._-]{20,}|AKIA[0-9A-Z]{16})/;

function allStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) allStrings(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) allStrings(v, out);
  return out;
}

/** Parse unknown data into a contract. Schema problems come back as issues, not exceptions. */
export function parseDepartmentContract(raw: unknown): { contract?: DepartmentContract; issues: ContractIssue[] } {
  const parsed = DepartmentContract.safeParse(raw);
  if (parsed.success) return { contract: parsed.data, issues: validateDepartmentContract(parsed.data) };
  return {
    issues: parsed.error.issues.map((i) => ({ code: "SCHEMA", kind: "schema" as const, message: `${i.path.join(".") || "(root)"}: ${i.message}` })),
  };
}

/** The checks that decide whether a department may be switched on. Empty list means the contract holds together. */
export function validateDepartmentContract(c: DepartmentContract): ContractIssue[] {
  const issues: ContractIssue[] = [];
  const add = (code: string, kind: IssueKind, message: string) => issues.push({ code, kind, message });

  const tools = c.connectors.flatMap((k) => k.tools.map((t) => ({ t, k })));
  const modelAgents = c.agents.filter((a) => a.kind === "model");

  // Permissions: read and write stay apart, writes are approved, nothing external while draft only.
  for (const { t, k } of tools) {
    if (t.mode === "read" && (t.effect !== "none" || t.scopes.some((s) => WRITE_WORDS.test(s))))
      add("READ_TOOL_WITH_WRITE_POWER", "permission", `${t.id} is marked read but has an effect or a write-like scope`);
    if (t.mode !== "read" && t.effect === "none") add("WRITE_TOOL_WITHOUT_EFFECT", "permission", `${t.id} is a write but declares no effect`);
    if (t.mode !== "read" && t.scopes.length === 0) add("WRITE_TOOL_WITHOUT_SCOPES", "permission", `${t.id} is a write with no named scopes`);
    if (t.effect === "external" && t.approval === "none") add("EXTERNAL_WRITE_WITHOUT_APPROVAL", "approval", `${t.id} reaches the outside world with no approval`);
    if (t.mode === "irreversible" && t.approval !== "passkey") add("IRREVERSIBLE_WITHOUT_PASSKEY", "approval", `${t.id} cannot be undone and must need a passkey`);
    if (t.mode !== "read" && t.idempotency_key.length === 0) add("WRITE_TOOL_WITHOUT_IDEMPOTENCY", "permission", `${t.id} has no idempotency key`);
    if (t.enabled && t.scopes.some((s) => AWAITING.test(s))) add("ENABLED_TOOL_WITH_UNKNOWN_SCOPE", "honesty", `${t.id} is enabled but its scope is still unknown`);
    if (t.enabled && !t.definition_hash) add("ENABLED_TOOL_NOT_PINNED", "permission", `${t.id} is enabled but its definition is not pinned by hash`);
    if (t.enabled && !k.revocable) add("ENABLED_TOOL_NOT_REVOCABLE", "permission", `${t.id} sits on a connector the owner cannot revoke`);
    if (c.permissions.autonomy === "draft_only" && t.enabled && t.effect === "external")
      add("DRAFT_ONLY_WITH_EXTERNAL_TOOL", "permission", `${t.id} is enabled but the department is draft only`);
    if (t.enabled && k.status === "new") add("ENABLED_TOOL_ON_UNBUILT_CONNECTOR", "honesty", `${t.id} is enabled on connector ${k.id}, which is not built`);
  }
  if (!c.permissions.pause_all) add("NO_PAUSE_SWITCH", "permission", "the department has no pause-all switch");
  if (c.permissions.autonomy === "earned") add("EARNED_AUTONOMY_NOT_BUILT", "honesty", "earned autonomy is a proposal; it needs a separately approved policy");

  // Separation of duties: the maker never checks its own work, a checker is code, a human approves.
  for (const a of c.agents) {
    if (a.makes && a.checks) add("MAKER_IS_CHECKER", "separation", `${a.id} both makes and checks`);
    if (a.checks && a.kind === "model") add("CHECKER_IS_A_MODEL", "separation", `${a.id} checks but is a model; the verdict must come from code`);
    if (a.kind === "model" && !a.model) add("MODEL_AGENT_WITHOUT_MODEL", "cost", `${a.id} is a model agent with no model named`);
    if (a.kind !== "model" && a.model) add("NON_MODEL_AGENT_WITH_MODEL", "schema", `${a.id} names a model but is not a model agent`);
    if (a.runs && a.kind === "model") add("RUNNER_IS_A_MODEL", "separation", `${a.id} runs actions but is a model; code runs actions`);
  }
  if (!c.agents.some((a) => a.checks)) add("NO_CHECKER", "separation", "no agent checks the work");
  if (!c.agents.some((a) => a.approves && a.kind === "human")) add("NO_HUMAN_APPROVER", "separation", "no human approves");
  if (c.agents.some((a) => a.approves && a.kind !== "human")) add("NON_HUMAN_APPROVER", "separation", "only a human may approve");

  // Cost: any model needs a gate that refuses before the call, and limits that match the allowed models.
  if (modelAgents.length > 0) {
    const g = c.cost_gate;
    if (c.model_limits.max_calls_per_run === 0 && modelAgents.length > 0) add("MODEL_AGENT_WITH_ZERO_CALLS", "cost", "a model agent is listed but max_calls_per_run is 0");
    if (c.model_limits.allowed_models.length === 0) add("NO_ALLOWED_MODELS", "cost", "a model agent is listed but no model is allowed");
    for (const a of modelAgents) {
      if (a.model && !c.model_limits.allowed_models.includes(a.model)) add("MODEL_NOT_ALLOWED", "cost", `${a.id} uses ${a.model}, which is not in allowed_models`);
    }
    if (c.status === "active" && (typeof g.cap_per_run_idr === "string" || typeof g.cap_per_period_idr === "string"))
      add("ACTIVE_WITH_UNKNOWN_CAP", "cost", "an active department needs numeric caps");
  }
  if (c.cost_gate.approver.trim() === "") add("COST_GATE_WITHOUT_APPROVER", "cost", "nobody approves a cost increase");
  if (typeof c.cost_gate.cap_per_run_idr === "number" && typeof c.cost_gate.cap_per_period_idr === "number" && c.cost_gate.cap_per_run_idr > c.cost_gate.cap_per_period_idr)
    add("RUN_CAP_ABOVE_PERIOD_CAP", "cost", "the per-run cap is higher than the per-period cap");

  // Approval gate: bound to what was approved, so a later edit voids it.
  const ag = c.approval_gate;
  const hasWrites = tools.some(({ t }) => t.mode !== "read");
  if (hasWrites && ag.required_for.length === 0) add("APPROVAL_GATE_EMPTY", "approval", "the department has writes but the gate holds nothing for approval");
  if (hasWrites && !(ag.bound_to.includes("artifact_hash") || ag.bound_to.includes("args_hash"))) add("APPROVAL_NOT_BOUND_TO_ARTIFACT", "approval", "approval is not bound to the artifact or arguments hash");
  if (hasWrites && !ag.bound_to.includes("action_hash")) add("APPROVAL_NOT_BOUND_TO_ACTION", "approval", "approval is not bound to the exact action (tool, arguments, idempotency key, expiry)");
  if (hasWrites && !ag.bound_to.includes("contract_hash")) add("APPROVAL_NOT_BOUND_TO_CONTRACT", "approval", "approval is not bound to the contract hash");

  // Idempotency.
  if (hasWrites && c.idempotency.key_parts.length === 0) add("NO_IDEMPOTENCY_KEY", "permission", "no idempotency key parts");
  if (c.idempotency.uncertain_outcome === "retry") add("UNCERTAIN_OUTCOME_RETRIED", "permission", "an unclear outcome must be reported, not retried automatically");

  // Evidence.
  const need: Array<z.infer<typeof EvidenceItem>> = ["input_refs", "validator_result", "receipt"];
  if (hasWrites) need.push("owner_approval");
  if (modelAgents.length > 0) need.push("usage_cost");
  for (const e of need) if (!c.evidence.includes(e)) add("MISSING_EVIDENCE", "evidence", `required evidence missing: ${e}`);
  if (c.fallback.length === 0) add("NO_FALLBACK", "evidence", "no fallback is written down");

  // Privacy and honesty.
  const text = allStrings(c);
  if (text.some((s) => EMAIL.test(s))) add("EMAIL_IN_CONTRACT", "privacy", "an email address is written in the contract");
  if (text.some((s) => SECRET.test(s))) add("SECRET_IN_CONTRACT", "privacy", "a token-like string is written in the contract");
  if (c.status === "active" && tools.some(({ k }) => k.status !== "exists" && k.tools.some((t) => t.enabled && t.mode !== "read" && t.effect === "external")))
    add("ACTIVE_WITH_UNBUILT_EXTERNAL_WRITE", "honesty", "an active department cannot rely on an external write that is not built");
  if (c.inputs.length === 0 || c.outputs.length === 0) add("NO_IO", "schema", "a department needs inputs and outputs");

  return issues;
}

/** Hash of the contract. Owner approvals are bound to it, so a changed contract voids them. */
export function contractHash(c: DepartmentContract): string {
  return hashOf(c);
}

/** Plain list of what a department may call, for the owner's screen. */
export function enabledTools(c: DepartmentContract): DepartmentTool[] {
  return c.connectors.flatMap((k) => k.tools).filter((t) => t.enabled);
}
