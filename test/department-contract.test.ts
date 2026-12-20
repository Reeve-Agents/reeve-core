import { describe, expect, it } from "vitest";
import { contractHash, enabledTools, parseDepartmentContract, validateDepartmentContract, type DepartmentContract } from "../src/departments/index";
import { marketingContract } from "../src/departments/marketing/index";

const clone = (): DepartmentContract => structuredClone(marketingContract);
const codes = (c: DepartmentContract) => validateDepartmentContract(c).map((i) => i.code);

function tool(c: DepartmentContract, id: string) {
  const t = c.connectors.flatMap((x) => x.tools).find((x) => x.id === id);
  if (!t) throw new Error(`no tool ${id}`);
  return t;
}

describe("BR-022: department contract: marketing", () => {
  it("is valid, stays a draft, and enables only the log stub and the read tool", () => {
    expect(validateDepartmentContract(marketingContract)).toEqual([]);
    expect(marketingContract.status).toBe("draft");
    expect(enabledTools(marketingContract).map((t) => t.id).sort()).toEqual(["log.publish_draft", "sheets.read_rows"]);
    expect(marketingContract.permissions.autonomy).toBe("draft_only");
    expect(marketingContract.cost_gate.cap_per_run_idr).toBe(0);
  });

  it("round-trips through the parser and has a stable hash that changes with any edit", () => {
    const r = parseDepartmentContract(JSON.parse(JSON.stringify(marketingContract)));
    expect(r.issues).toEqual([]);
    expect(contractHash(r.contract!)).toBe(contractHash(marketingContract));
    const c = clone();
    c.goal += " ";
    expect(contractHash(c)).not.toBe(contractHash(marketingContract));
  });

  it("reports schema problems as issues instead of throwing", () => {
    const r = parseDepartmentContract({ id: "x" });
    expect(r.contract).toBeUndefined();
    expect(r.issues[0]?.code).toBe("SCHEMA");
  });
});

describe("BR-022: department contract: planted defects", () => {
  const cases: Array<[string, string, (c: DepartmentContract) => void]> = [
    ["enabled external tool under draft_only", "DRAFT_ONLY_WITH_EXTERNAL_TOOL", (c) => { tool(c, "instagram.create_post").enabled = true; }],
    ["read tool with a write scope", "READ_TOOL_WITH_WRITE_POWER", (c) => { tool(c, "sheets.read_rows").scopes = ["spreadsheets"]; tool(c, "sheets.read_rows").scopes.push("sheets.write"); }],
    ["write tool without scopes", "WRITE_TOOL_WITHOUT_SCOPES", (c) => { tool(c, "log.publish_draft").scopes = []; }],
    ["irreversible tool without a passkey", "IRREVERSIBLE_WITHOUT_PASSKEY", (c) => { tool(c, "instagram.create_post").approval = "owner_ask"; }],
    ["write tool without idempotency key", "WRITE_TOOL_WITHOUT_IDEMPOTENCY", (c) => { tool(c, "log.publish_draft").idempotency_key = []; }],
    ["enabled tool with an unknown scope", "ENABLED_TOOL_WITH_UNKNOWN_SCOPE", (c) => { tool(c, "log.publish_draft").scopes = ["[AWAITING DATA: scope]"]; }],
    ["enabled tool without a pin", "ENABLED_TOOL_NOT_PINNED", (c) => { delete tool(c, "log.publish_draft").definition_hash; }],
    ["writes exist but the approval is not bound to the action", "APPROVAL_NOT_BOUND_TO_ACTION", (c) => { c.approval_gate.bound_to = ["artifact_hash", "contract_hash"]; }],
    ["no pause switch", "NO_PAUSE_SWITCH", (c) => { c.permissions.pause_all = false; }],
    ["earned autonomy that is not built", "EARNED_AUTONOMY_NOT_BUILT", (c) => { c.permissions.autonomy = "earned"; }],
    ["maker is checker", "MAKER_IS_CHECKER", (c) => { c.agents[0]!.checks = true; }],
    ["checker is a model", "CHECKER_IS_A_MODEL", (c) => { c.agents[1]!.kind = "model"; c.agents[1]!.model = "claude-haiku-5-5"; }],
    ["no checker", "NO_CHECKER", (c) => { c.agents[1]!.checks = false; }],
    ["no human approver", "NO_HUMAN_APPROVER", (c) => { c.agents[3]!.approves = false; }],
    ["model not on the allow list", "MODEL_NOT_ALLOWED", (c) => { c.model_limits.allowed_models = ["some-other-model"]; }],
    ["no allowed models", "NO_ALLOWED_MODELS", (c) => { c.model_limits.allowed_models = []; }],
    ["run cap above period cap", "RUN_CAP_ABOVE_PERIOD_CAP", (c) => { c.cost_gate.cap_per_run_idr = 100; c.cost_gate.cap_per_period_idr = 50; }],
    ["active with unknown cap", "ACTIVE_WITH_UNKNOWN_CAP", (c) => { c.status = "active"; c.cost_gate.cap_per_run_idr = "[AWAITING DECISION: cap]"; }],
    ["empty approval gate", "APPROVAL_GATE_EMPTY", (c) => { c.approval_gate.required_for = []; }],
    ["approval not bound to the artifact", "APPROVAL_NOT_BOUND_TO_ARTIFACT", (c) => { c.approval_gate.bound_to = ["contract_hash"]; }],
    ["approval not bound to the contract", "APPROVAL_NOT_BOUND_TO_CONTRACT", (c) => { c.approval_gate.bound_to = ["artifact_hash"]; }],
    ["no idempotency key", "NO_IDEMPOTENCY_KEY", (c) => { c.idempotency.key_parts = []; }],
    ["uncertain outcome retried", "UNCERTAIN_OUTCOME_RETRIED", (c) => { c.idempotency.uncertain_outcome = "retry"; }],
    ["missing receipt evidence", "MISSING_EVIDENCE", (c) => { c.evidence = c.evidence.filter((e) => e !== "receipt"); }],
    ["no fallback", "NO_FALLBACK", (c) => { c.fallback = []; }],
    ["email in the contract", "EMAIL_IN_CONTRACT", (c) => { c.goal = `Write to owner${String.fromCharCode(64)}contoh.test about posts`; }],
    ["secret in the contract", "SECRET_IN_CONTRACT", (c) => { c.goal = `use key ${"sk-" + "a".repeat(24)} for posts`; }],
    ["active with an unbuilt external write", "ACTIVE_WITH_UNBUILT_EXTERNAL_WRITE", (c) => { c.status = "active"; c.permissions.autonomy = "approved_only"; tool(c, "instagram.create_post").enabled = true; tool(c, "instagram.create_post").scopes = ["instagram_content_publish"]; }],
  ];

  for (const [name, code, mutate] of cases) {
    it(`flags: ${name}`, () => {
      const c = clone();
      mutate(c);
      expect(codes(c)).toContain(code);
    });
  }
});
