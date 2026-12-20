import type { ToolDefinition } from "../pinning";

/*
 * The definitions of the two enabled Marketing tools, as the owner reviewed them. The contract pins
 * the hash of each. A connector that serves something else is refused before the call.
 * The idempotency key is not an argument of the tool; it travels next to the arguments.
 */

export const sheetsReadDefinition: ToolDefinition = {
  name: "sheets.read_rows",
  description: "Read rows from the owner's own sheet. Read only. Returns the cells as text.",
  input_schema: {
    type: "object",
    properties: { sheet: { type: "string" }, range: { type: "string" } },
    required: ["sheet", "range"],
    additionalProperties: false,
  },
  mode: "read",
  scopes: ["spreadsheets.readonly"],
};

export const logPublishDefinition: ToolDefinition = {
  name: "log.publish_draft",
  description: "Append one approved draft to the local log. Nothing is posted anywhere.",
  input_schema: {
    type: "object",
    properties: { channel: { type: "string", enum: ["instagram"] }, slot_id: { type: "string" }, text: { type: "string" } },
    required: ["channel", "slot_id", "text"],
    additionalProperties: false,
  },
  mode: "write",
  scopes: ["log.append"],
};

export const marketingToolDefinitions: readonly ToolDefinition[] = [sheetsReadDefinition, logPublishDefinition];
