import { hashOf } from "./hash";
import type { DepartmentContract, DepartmentTool, ToolMode } from "./contract";

/*
 * Pinned tool definitions. A connector can change what a tool says about itself after the owner
 * approved it: a description with new instructions (tool poisoning), an input schema that quietly
 * accepts more, a read tool that becomes a write tool, a new scope, or a tool that vanishes.
 *
 * The contract stores a hash of the definition the owner reviewed. Before every call the checker
 * compares the LIVE definition with that pin and refuses on any drift, with a reason a person can
 * read. It is plain code and it never calls the tool. Any change is refused, narrowing too: the
 * owner re-reviews and pins again.
 *
 * Limit: a pin proves "unchanged since review", not "safe". A poisoned description that is pinned
 * on day one stays pinned. The review at pin time is a human step.
 */

export interface ToolDefinition {
  /** The tool id, for example log.publish_draft. */
  name: string;
  description: string;
  /** JSON schema of the arguments. Kept as data; it is hashed, never interpreted. */
  input_schema: unknown;
  mode: ToolMode;
  scopes: string[];
}

/** The form that is hashed. Scopes are a set, so their order does not matter. */
export function canonicalDefinition(d: ToolDefinition): Record<string, unknown> {
  return { name: d.name, description: d.description, input_schema: d.input_schema, mode: d.mode, scopes: [...new Set(d.scopes)].sort() };
}

export function definitionHash(d: ToolDefinition): string {
  return hashOf(canonicalDefinition(d));
}

export function definitionParts(d: ToolDefinition): { description_hash: string; input_schema_hash: string } {
  return { description_hash: hashOf(d.description), input_schema_hash: hashOf(d.input_schema) };
}

/** What the owner pins: the whole hash plus the two parts that make refusals specific. */
export function pinOf(d: ToolDefinition): Pick<DepartmentTool, "definition_hash" | "definition_parts"> {
  return { definition_hash: definitionHash(d), definition_parts: definitionParts(d) };
}

export type PinCode =
  | "TOOL_NOT_IN_CONTRACT"
  | "TOOL_NOT_ENABLED"
  | "TOOL_NOT_PINNED"
  | "TOOL_MISSING"
  | "AMBIGUOUS_LIVE_DEFINITION"
  | "MODE_CHANGED"
  | "SCOPE_ADDED"
  | "SCOPE_REMOVED"
  | "DESCRIPTION_CHANGED"
  | "SCHEMA_CHANGED"
  | "DEFINITION_CHANGED";

export interface PinVerdict {
  ok: boolean;
  tool: string;
  code?: PinCode;
  detail?: string;
  expected_hash?: string;
  actual_hash?: string;
}

export interface PinOptions {
  /** Switch rules off. Only for the planted-defect audit, to prove a weakened guard shows survivors. */
  disable?: PinCode[];
}

const refuse = (tool: string, code: PinCode, detail: string, expected_hash?: string, actual_hash?: string): PinVerdict => ({ ok: false, tool, code, detail, expected_hash, actual_hash });

/** Compare the live definition of one tool with the pin in the contract. Never calls the tool. */
export function checkToolPin(contract: DepartmentContract, toolId: string, live: readonly ToolDefinition[], opt: PinOptions = {}): PinVerdict {
  const off = new Set(opt.disable ?? []);
  const on = (c: PinCode) => !off.has(c);
  const ok: PinVerdict = { ok: true, tool: toolId };

  const tool = contract.connectors.flatMap((k) => k.tools).find((t) => t.id === toolId);
  if (!tool) return on("TOOL_NOT_IN_CONTRACT") ? refuse(toolId, "TOOL_NOT_IN_CONTRACT", `${toolId} is not a tool of ${contract.id}`) : ok;
  if (!tool.enabled && on("TOOL_NOT_ENABLED")) return refuse(toolId, "TOOL_NOT_ENABLED", `${toolId} is listed but not enabled`);
  if (!tool.definition_hash) return on("TOOL_NOT_PINNED") ? refuse(toolId, "TOOL_NOT_PINNED", `${toolId} has no pinned definition hash`) : ok;
  const pinned = tool.definition_hash;

  const same = live.filter((d) => d.name === toolId);
  if (same.length === 0) return on("TOOL_MISSING") ? refuse(toolId, "TOOL_MISSING", `${toolId} is not offered by the connector any more`, pinned) : ok;
  if (same.length > 1 && on("AMBIGUOUS_LIVE_DEFINITION")) return refuse(toolId, "AMBIGUOUS_LIVE_DEFINITION", `the connector offers ${same.length} tools named ${toolId}`, pinned);
  const def = same[0] as ToolDefinition;
  const actual = definitionHash(def);

  if (def.mode !== tool.mode && on("MODE_CHANGED")) return refuse(toolId, "MODE_CHANGED", `mode changed from ${tool.mode} to ${def.mode}`, pinned, actual);

  const pinnedScopes = new Set(tool.scopes);
  const liveScopes = new Set(def.scopes);
  const added = [...liveScopes].filter((s) => !pinnedScopes.has(s));
  const removed = [...pinnedScopes].filter((s) => !liveScopes.has(s));
  if (added.length > 0 && on("SCOPE_ADDED")) return refuse(toolId, "SCOPE_ADDED", `new scope: ${added.join(", ")}`, pinned, actual);
  if (removed.length > 0 && on("SCOPE_REMOVED")) return refuse(toolId, "SCOPE_REMOVED", `scope no longer offered: ${removed.join(", ")}; re-review and pin again`, pinned, actual);

  const parts = tool.definition_parts;
  if (parts) {
    const p = definitionParts(def);
    if (p.description_hash !== parts.description_hash && on("DESCRIPTION_CHANGED")) return refuse(toolId, "DESCRIPTION_CHANGED", "the description is not the one the owner reviewed (possible tool poisoning)", pinned, actual);
    if (p.input_schema_hash !== parts.input_schema_hash && on("SCHEMA_CHANGED")) return refuse(toolId, "SCHEMA_CHANGED", "the input schema is not the one the owner reviewed (it may accept more than before)", pinned, actual);
  }

  if (actual !== pinned && on("DEFINITION_CHANGED")) return refuse(toolId, "DEFINITION_CHANGED", "the definition no longer matches its pin", pinned, actual);
  return { ...ok, expected_hash: pinned, actual_hash: actual };
}

/** Check every enabled tool of the contract. Used before a department is switched on. */
export function checkAllPins(contract: DepartmentContract, live: readonly ToolDefinition[], opt: PinOptions = {}): PinVerdict[] {
  return contract.connectors.flatMap((k) => k.tools).filter((t) => t.enabled).map((t) => checkToolPin(contract, t.id, live, opt));
}
