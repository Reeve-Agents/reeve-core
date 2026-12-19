import { DepartmentContract } from "../contract";
import { pinOf } from "../pinning";
import { logPublishDefinition, sheetsReadDefinition } from "./tools";

/*
 * The Marketing and Content department as a contract. Status stays "draft": the loop is tested on
 * synthetic data only, the publish connector is a log stub, and the money cap is Rp0 until the
 * owner decides otherwise.
 */

export const marketingContract: DepartmentContract = DepartmentContract.parse({
  id: "dept-marketing-content",
  name: "Marketing and Content",
  version: "0.1.0",
  status: "draft",
  owner_role: "business owner",
  goal: "Plan next week's posts from last week's sales, draft them, check every claim against the owner's own data, and hand the owner a draft to approve. Nothing is posted without the owner.",
  inputs: [
    { id: "catalogue", source: "owner sheet", description: "Products with price and unit" },
    { id: "approved_offers", source: "owner sheet", description: "Offers with dates and the wording the owner allows" },
    { id: "sales", source: "owner sheet", description: "Units and revenue per product per week" },
    { id: "facts", source: "owner sheet", description: "Facts the owner approved for use in posts" },
    { id: "approved_links", source: "owner sheet", description: "Links a post may contain" },
  ],
  forbidden_inputs: ["customer names", "customer phone numbers", "private chats", "payment data"],
  outputs: [
    { id: "week_plan", kind: "draft", destination: "owner screen", format: "slots with allowed numbers and evidence" },
    { id: "post_drafts", kind: "draft", destination: "owner screen", format: "text, one per slot, with the check result" },
    { id: "publish_log", kind: "action", destination: "log only", format: "log line, never a real post" },
    { id: "receipts", kind: "receipt", destination: "receipt chain", format: "hash-chained record per outcome" },
  ],
  agents: [
    { id: "worker", role: "worker", kind: "model", model: "claude-haiku-5-5", makes: true, checks: false, runs: false, approves: false },
    { id: "validator", role: "validator", kind: "code", makes: false, checks: true, runs: false, approves: false },
    { id: "operator", role: "operator", kind: "code", makes: false, checks: false, runs: true, approves: false },
    { id: "owner", role: "owner", kind: "human", makes: false, checks: false, runs: false, approves: true },
    { id: "meko", role: "meko", kind: "code", makes: false, checks: false, runs: false, approves: false },
  ],
  connectors: [
    {
      id: "sheets",
      status: "exists",
      revocable: true,
      tools: [{ id: "sheets.read_rows", mode: "read", effect: "none", scopes: ["spreadsheets.readonly"], approval: "none", enabled: true, idempotency_key: [], ...pinOf(sheetsReadDefinition) }],
    },
    {
      id: "meko",
      status: "exists",
      revocable: true,
      tools: [{ id: "meko.write_artifact", mode: "write", effect: "internal", scopes: ["meko.artifacts"], approval: "none", enabled: false, idempotency_key: ["business_id", "artifact_hash"] }],
    },
    {
      id: "log",
      status: "stub",
      revocable: true,
      tools: [{ id: "log.publish_draft", mode: "write", effect: "internal", scopes: ["log.append"], approval: "owner_ask", enabled: true, idempotency_key: ["business_id", "slot_id", "artifact_hash"], ...pinOf(logPublishDefinition) }],
    },
    {
      id: "instagram",
      status: "new",
      revocable: true,
      tools: [
        {
          id: "instagram.create_post",
          mode: "irreversible",
          effect: "external",
          scopes: ["[AWAITING DATA: exact publish scope, not verified]"],
          approval: "passkey",
          enabled: false,
          idempotency_key: ["business_id", "slot_id", "artifact_hash"],
        },
      ],
    },
  ],
  permissions: {
    autonomy: "draft_only",
    denied: ["send_whatsapp", "send_email", "payments", "delete_posts", "read_customer_personal_data"],
    egress_hosts: [],
    pause_all: true,
  },
  model_limits: { allowed_models: ["claude-haiku-5-5"], max_calls_per_run: 12, max_input_tokens_per_call: 1500, max_output_tokens_per_call: 400 },
  cost_gate: { currency: "IDR", cap_per_run_idr: 0, cap_per_period_idr: 0, period: "month", on_exceed: "refuse_before_call", on_unknown_price: "refuse", approver: "owner" },
  approval_gate: { required_for: ["log.publish_draft", "instagram.create_post"], bound_to: ["artifact_hash", "contract_hash", "action_hash"], approver: "owner" },
  idempotency: { key_parts: ["business_id", "slot_id", "artifact_hash"], uncertain_outcome: "report_and_stop" },
  evidence: ["input_refs", "validator_result", "owner_approval", "receipt", "usage_cost"],
  fallback: [
    { when: "the cost gate refuses or the model fails", then: "the template writer drafts the text; the reason is written in the receipt" },
    { when: "a draft fails the check twice", then: "it is held for the owner and can never be approved" },
    { when: "an input is missing", then: "the slot is left out and the gap is written as [AWAITING DATA: ...]" },
  ],
  kpis: [
    { id: "claim_defects_escaped", measured_from: "planted-defect audit survivors (target 0)" },
    { id: "drafts_approved_without_edit", measured_from: "owner approval records" },
    { id: "cost_per_run_idr", measured_from: "cost gate records" },
  ],
});
