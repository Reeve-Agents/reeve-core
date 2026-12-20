import { DepartmentContract } from '../contract';
import { pinOf, type ToolDefinition } from '../pinning';

export const publishScheduleDefinition: ToolDefinition = {
  name: 'people.publish_schedule', description: 'Record an approved schedule in the local demo log only.',
  input_schema: { type: 'object', properties: { schedule: { type: 'array' } }, required: ['schedule'], additionalProperties: false },
  mode: 'write', scopes: ['log.append'],
};
export const approvePayDefinition: ToolDefinition = {
  name: 'people.approve_pay_draft', description: 'Approve a pay draft. This demo cannot perform this irreversible action.',
  input_schema: { type: 'object', properties: { draft: { type: 'array' } }, required: ['draft'], additionalProperties: false },
  mode: 'irreversible', scopes: ['pay.approve'],
};
export const peopleToolDefinitions = [publishScheduleDefinition, approvePayDefinition] as const;
export const peopleContract: DepartmentContract = DepartmentContract.parse({
  id: 'dept-people', name: 'People and Staff', version: '0.1.0', status: 'draft', owner_role: 'business owner',
  goal: 'Prepare synthetic schedules and pay drafts for owner review.',
  inputs: [{ id: 'staff', source: 'synthetic fixture', description: 'Availability and owner-set rates' }],
  forbidden_inputs: ['real staff data'],
  outputs: [{ id: 'schedule', kind: 'draft', destination: 'owner', format: 'shift list' }, { id: 'pay', kind: 'draft', destination: 'owner', format: 'pay draft' }],
  agents: [
    { id: 'worker', role: 'worker', kind: 'code', makes: true, checks: false, runs: false, approves: false },
    { id: 'validator', role: 'validator', kind: 'code', makes: false, checks: true, runs: false, approves: false },
    { id: 'operator', role: 'operator', kind: 'code', makes: false, checks: false, runs: true, approves: false },
    { id: 'owner', role: 'owner', kind: 'human', makes: false, checks: false, runs: false, approves: true },
  ],
  connectors: [{ id: 'people-log', status: 'stub', revocable: true, tools: [
    { id: publishScheduleDefinition.name, mode: 'write', effect: 'internal', scopes: publishScheduleDefinition.scopes, approval: 'owner_ask', enabled: true, idempotency_key: ['artifact_hash'], ...pinOf(publishScheduleDefinition) },
    { id: approvePayDefinition.name, mode: 'irreversible', effect: 'internal', scopes: approvePayDefinition.scopes, approval: 'passkey', enabled: true, idempotency_key: ['artifact_hash'], ...pinOf(approvePayDefinition) },
  ] }],
  permissions: { autonomy: 'draft_only', denied: ['payment', 'external_send'], egress_hosts: [], pause_all: true },
  model_limits: { allowed_models: [], max_calls_per_run: 0, max_input_tokens_per_call: 0, max_output_tokens_per_call: 0 },
  cost_gate: { currency: 'IDR', cap_per_run_idr: 0, cap_per_period_idr: 0, period: 'month', on_exceed: 'refuse_before_call', on_unknown_price: 'refuse', approver: 'owner' },
  approval_gate: { required_for: peopleToolDefinitions.map(t => t.name), bound_to: ['artifact_hash', 'contract_hash', 'action_hash'], approver: 'owner' },
  idempotency: { key_parts: ['artifact_hash'], uncertain_outcome: 'report_and_stop' },
  evidence: ['input_refs', 'validator_result', 'owner_approval', 'receipt'],
  fallback: [{ when: 'approval or pin check fails', then: 'hold the draft' }], kpis: [],
});
