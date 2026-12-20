import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  auditActionApproval, auditToolPinning, plantedApprovalDefects, plantedPinDefects,
  marketing, type DepartmentContract, type GuardCode, type PinCode,
} from "../src/departments/index";

const { marketingContract, logPublishDefinition, sheetsReadDefinition } = marketing;
const NOW = "2026-12-20T09:00:00.000Z";
const clone = <T>(x: T): T => structuredClone(x);

const ALL_PIN_CODES: PinCode[] = ["TOOL_NOT_IN_CONTRACT", "TOOL_NOT_ENABLED", "TOOL_NOT_PINNED", "TOOL_MISSING", "AMBIGUOUS_LIVE_DEFINITION", "MODE_CHANGED", "SCOPE_ADDED", "SCOPE_REMOVED", "DESCRIPTION_CHANGED", "SCHEMA_CHANGED", "DEFINITION_CHANGED"];
const ALL_GUARD_CODES: GuardCode[] = ["NOT_GRANTED", "TOOL_NOT_IN_CONTRACT", "TOOL_NOT_ENABLED", "NOT_A_WRITE", "IRREVERSIBLE_NEEDS_PASSKEY", "METHOD_UNKNOWN", "TOOL_MISMATCH", "CONTRACT_CHANGED", "ARGS_CHANGED", "KEY_CHANGED", "APPROVAL_TAMPERED", "TTL_INVALID", "TTL_TOO_LONG", "EXPIRED", "APPROVAL_NOT_ISSUED", "KEY_REUSED_WITH_DIFFERENT_ARGS", "REPLAY_AFTER_SUCCESS", "RETRY_AFTER_UNCERTAIN", "ALREADY_EXECUTING"];

function withSecondWriteTool(): DepartmentContract {
  const c = clone(marketingContract);
  const meko = c.connectors.flatMap((k) => k.tools).find((t) => t.id === "meko.write_artifact");
  if (meko) meko.enabled = true;
  return c;
}
const approvalCase = (contract: DepartmentContract) => ({
  contract, tool: "log.publish_draft",
  args: { channel: "instagram", slot_id: "mon", text: "Kos Melati, kamar kosong." },
  idempotency_key: "key-audit-1", now: NOW,
});

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => { throw new Error("network is not allowed in tests"); });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("BR-028: planted pin defects", () => {
  it("has at least 10 defects", () => {
    expect(plantedPinDefects.length).toBeGreaterThanOrEqual(10);
    expect(new Set(plantedPinDefects.map((d) => d.id)).size).toBe(plantedPinDefects.length);
  });

  for (const def of [logPublishDefinition, sheetsReadDefinition]) {
    it(`catches every defect on ${def.name} with zero survivors`, () => {
      const r = auditToolPinning(marketingContract, def, {});
      expect(r.clean_ok).toBe(true);
      expect(r.total).toBeGreaterThanOrEqual(10);
      expect(r.survivors).toEqual([]);
      expect(r.executed).toEqual([]);
      expect(r.caught.length).toBe(r.total);
    });
  }

  it("a guard with every rule switched off lets every defect through", () => {
    const r = auditToolPinning(marketingContract, logPublishDefinition, { disable: ALL_PIN_CODES });
    expect(r.survivors.length).toBe(r.total);
    expect(r.caught).toEqual([]);
    expect(r.executed.length).toBeGreaterThan(5);
    for (const id of r.executed) expect(r.survivors).toContain(id);
  });

  const singles: Array<[PinCode, string]> = [
    ["DESCRIPTION_CHANGED", "description_poisoned"],
    ["SCHEMA_CHANGED", "schema_property_added"],
    ["MODE_CHANGED", "mode_escalated"],
    ["SCOPE_ADDED", "scope_added"],
    ["TOOL_MISSING", "tool_missing"],
  ];
  for (const [code, defect] of singles) {
    it(`switching off ${code} makes ${defect} survive`, () => {
      const r = auditToolPinning(marketingContract, logPublishDefinition, { disable: [code] });
      expect(r.survivors).toContain(defect);
    });
  }
});

describe("BR-027: planted approval defects", () => {
  it("has at least 10 defects", () => {
    expect(plantedApprovalDefects.length).toBeGreaterThanOrEqual(10);
    expect(new Set(plantedApprovalDefects.map((d) => d.id)).size).toBe(plantedApprovalDefects.length);
  });

  it("catches every defect with zero survivors and the clean run still executes", async () => {
    const r = await auditActionApproval(approvalCase(withSecondWriteTool()), {});
    expect(r.clean_ok).toBe(true);
    expect(r.survivors).toEqual([]);
    expect(r.executed).toEqual([]);
    expect(r.caught.length).toBe(r.total);
    expect(r.caught.length).toBeGreaterThanOrEqual(10);
    expect(r.skipped).toEqual([]);
  });

  it("skips (and reports) defects that need a second tool when none is enabled", async () => {
    const r = await auditActionApproval(approvalCase(marketingContract), {});
    expect(r.skipped).toContain("tool_swapped");
    expect(r.survivors).toEqual([]);
  });

  it("a guard with every rule switched off lets every defect through, and some really execute", async () => {
    const r = await auditActionApproval(approvalCase(withSecondWriteTool()), { disable: ALL_GUARD_CODES });
    expect(r.survivors.length).toBe(r.total);
    expect(r.caught).toEqual([]);
    expect(r.executed.length).toBeGreaterThan(5);
    for (const id of r.executed) expect(r.survivors).toContain(id);
  });

  const singles: Array<[GuardCode, string]> = [
    ["ARGS_CHANGED", "args_one_char_changed"],
    ["EXPIRED", "expired"],
    ["KEY_CHANGED", "key_changed"],
    ["REPLAY_AFTER_SUCCESS", "replay_after_success"],
    ["KEY_REUSED_WITH_DIFFERENT_ARGS", "key_reused_with_other_args"],
    ["CONTRACT_CHANGED", "contract_changed"],
  ];
  for (const [code, defect] of singles) {
    it(`switching off ${code} makes ${defect} survive`, async () => {
      const r = await auditActionApproval(approvalCase(withSecondWriteTool()), { disable: [code] });
      expect(r.survivors).toContain(defect);
    });
  }
});
