import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionGuard, MAX_APPROVAL_TTL_MS, DEFAULT_APPROVAL_TTL_MS, actionHashOf, bindingOf, marketing, type ActionApproval, type ActionRequest, type DepartmentContract } from "../src/departments/index";

const { marketingContract } = marketing;
const NOW = "2026-12-20T09:00:00.000Z";
const at = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();
const clone = <T>(x: T): T => structuredClone(x);
const req = (over: Partial<ActionRequest> = {}): ActionRequest => ({ tool: "log.publish_draft", args: { channel: "instagram", slot_id: "mon", text: "Kos Melati, kamar kosong." }, idempotency_key: "key-1", ...over });
const ok = async () => "ran";

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => { throw new Error("network is not allowed in tests"); });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("BR-027: grant", () => {
  it("binds the approval to contract, tool, arguments, key and expiry, and keeps the method honest", () => {
    const g = new ActionGuard();
    const a = g.grant(marketingContract, req(), "approve", NOW);
    expect(a.method).toBe("demo-stub-no-passkey");
    expect(a.expires_at).toBe(at(DEFAULT_APPROVAL_TTL_MS));
    expect(a.action_hash).toBe(actionHashOf({ contract_hash: a.contract_hash, tool: a.tool, args: req().args, idempotency_key: "key-1", expires_at: a.expires_at }));
    const b = bindingOf(a);
    expect(JSON.stringify(b)).not.toContain("Kos Melati");
    expect(b.args_hash).toBe(a.args_hash);
  });

  it("throws for an unknown tool, a read tool, an empty key and a bad lifetime", () => {
    const g = new ActionGuard();
    expect(() => g.grant(marketingContract, req({ tool: "ghost.tool" }), "approve", NOW)).toThrow(/TOOL_NOT_IN_CONTRACT/);
    expect(() => g.grant(marketingContract, req({ tool: "sheets.read_rows" }), "approve", NOW)).toThrow(/NOT_A_WRITE/);
    expect(() => g.grant(marketingContract, req({ idempotency_key: " " }), "approve", NOW)).toThrow(/KEY/);
    expect(() => g.grant(marketingContract, req(), "approve", NOW, 0)).toThrow(/TTL_INVALID/);
    expect(() => g.grant(marketingContract, req(), "approve", NOW, MAX_APPROVAL_TTL_MS + 1)).toThrow(/TTL_INVALID/);
    expect(() => g.grant(marketingContract, req(), "approve", "not a date")).toThrow(/TTL_INVALID/);
  });
});

describe("BR-027: run", () => {
  it("runs once with the exact approved action", async () => {
    const g = new ActionGuard();
    const a = g.grant(marketingContract, req(), "approve", NOW);
    const calls = vi.fn(ok);
    const r = await g.run(marketingContract, req(), a, at(1000), calls);
    expect(r).toEqual({ status: "done", result: "ran" });
    expect(calls).toHaveBeenCalledTimes(1);
    expect(g.keyState("key-1")).toBe("succeeded");
  });

  it("accepts the same arguments in another key order (benign)", async () => {
    const g = new ActionGuard();
    const a = g.grant(marketingContract, req(), "approve", NOW);
    const swapped = req({ args: { text: "Kos Melati, kamar kosong.", slot_id: "mon", channel: "instagram" } });
    expect((await g.run(marketingContract, swapped, a, NOW, ok)).status).toBe("done");
  });

  const refusals: Array<[string, string, (g: ActionGuard, a: ActionApproval) => Promise<{ status: string; code?: string; detail?: string }>]> = [
    ["one character of the text changes", "ARGS_CHANGED", (g, a) => g.run(marketingContract, req({ args: { channel: "instagram", slot_id: "mon", text: "Kos Melati, kamar kosong!" } }), a, NOW, ok)],
    ["the approval expires", "EXPIRED", (g, a) => g.run(marketingContract, req(), a, at(DEFAULT_APPROVAL_TTL_MS + 1), ok)],
    ["the approval is used exactly at its expiry", "EXPIRED", (g, a) => g.run(marketingContract, req(), a, at(DEFAULT_APPROVAL_TTL_MS), ok)],
    ["the key differs", "KEY_CHANGED", (g, a) => g.run(marketingContract, req({ idempotency_key: "key-2" }), a, NOW, ok)],
    ["the expiry is edited", "APPROVAL_TAMPERED", (g, a) => g.run(marketingContract, req(), { ...a, expires_at: at(3 * 60 * 60 * 1000) }, NOW, ok)],
  ];
  for (const [name, code, attempt] of refusals) {
    it(`refuses when ${name}`, async () => {
      const g = new ActionGuard();
      const a = g.grant(marketingContract, req(), "approve", NOW);
      const r = await attempt(g, a);
      expect(r.status).toBe("refused");
      expect(r.code).toBe(code);
      expect(r.detail?.length).toBeGreaterThan(10);
      expect(g.keyState("key-1")).toBeUndefined();
    });
  }

  it("refuses a replay after success, even with a fresh approval", async () => {
    const g = new ActionGuard();
    await g.run(marketingContract, req(), g.grant(marketingContract, req(), "approve", NOW), NOW, ok);
    const again = await g.run(marketingContract, req(), g.grant(marketingContract, req(), "approve", at(1000)), at(1000), ok);
    expect(again).toMatchObject({ status: "refused", code: "REPLAY_AFTER_SUCCESS" });
  });

  it("refuses a used key that comes back with other arguments", async () => {
    const g = new ActionGuard();
    await g.run(marketingContract, req(), g.grant(marketingContract, req(), "approve", NOW), NOW, ok);
    const other = req({ args: { channel: "instagram", slot_id: "mon", text: "Another text" } });
    const r = await g.run(marketingContract, other, g.grant(marketingContract, other, "approve", NOW), NOW, ok);
    expect(r).toMatchObject({ status: "refused", code: "KEY_REUSED_WITH_DIFFERENT_ARGS" });
  });

  it("a tool that throws closes the key as uncertain and is never retried", async () => {
    const g = new ActionGuard();
    const boom = vi.fn(async () => { throw new Error("disk full"); });
    const first = await g.run(marketingContract, req(), g.grant(marketingContract, req(), "approve", NOW), NOW, boom);
    expect(first).toEqual({ status: "uncertain", error: "disk full" });
    const retry = await g.run(marketingContract, req(), g.grant(marketingContract, req(), "approve", NOW), NOW, boom);
    expect(retry).toMatchObject({ status: "refused", code: "RETRY_AFTER_UNCERTAIN" });
    expect(boom).toHaveBeenCalledTimes(1);
  });

  it("a double click runs the tool once", async () => {
    const g = new ActionGuard();
    const a = g.grant(marketingContract, req(), "approve", NOW);
    let release: () => void = () => undefined;
    const gate = new Promise<string>((res) => { release = () => res("late"); });
    const fn = vi.fn(() => gate);
    const first = g.run(marketingContract, req(), a, NOW, fn);
    const second = await g.run(marketingContract, req(), a, NOW, fn);
    release();
    expect((await first).status).toBe("done");
    expect(second).toMatchObject({ status: "refused", code: "ALREADY_EXECUTING" });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("refuses a rejection, a forged passkey label and an approval the guard never issued", async () => {
    const g = new ActionGuard();
    expect(await g.run(marketingContract, req(), g.grant(marketingContract, req(), "reject", NOW), NOW, ok)).toMatchObject({ code: "NOT_GRANTED" });
    const a = g.grant(marketingContract, req(), "approve", NOW);
    expect(await g.run(marketingContract, req(), { ...a, method: "passkey-webauthn" as never }, NOW, ok)).toMatchObject({ code: "METHOD_UNKNOWN" });
    const foreign = new ActionGuard().grant(marketingContract, req(), "approve", NOW);
    const fresh = new ActionGuard();
    expect(await fresh.run(marketingContract, req(), foreign, NOW, ok)).toMatchObject({ code: "APPROVAL_NOT_ISSUED" });
  });

  it("refuses a changed contract, a disabled tool, a swapped tool and a read tool", async () => {
    const g = new ActionGuard();
    const a = g.grant(marketingContract, req(), "approve", NOW);
    const edited: DepartmentContract = clone(marketingContract);
    edited.goal += " more";
    expect(await g.run(edited, req(), a, NOW, ok)).toMatchObject({ code: "CONTRACT_CHANGED" });
    const off = clone(marketingContract);
    off.connectors.flatMap((k) => k.tools).find((t) => t.id === "log.publish_draft")!.enabled = false;
    expect(await g.run(off, req(), g.grant(off, req(), "approve", NOW), NOW, ok)).toMatchObject({ code: "TOOL_NOT_ENABLED" });
    expect(await g.run(marketingContract, req({ tool: "meko.write_artifact" }), a, NOW, ok)).toMatchObject({ code: "TOOL_NOT_ENABLED" });
    expect(await g.run(marketingContract, req({ tool: "sheets.read_rows" }), { ...a, tool: "sheets.read_rows" }, NOW, ok)).toMatchObject({ code: "NOT_A_WRITE" });
  });

  it("never lets the stub approve an irreversible tool", async () => {
    const g = new ActionGuard();
    const c = clone(marketingContract);
    const t = c.connectors.flatMap((k) => k.tools).find((x) => x.id === "instagram.create_post")!;
    t.enabled = true;
    const r = req({ tool: "instagram.create_post" });
    const res = await g.run(c, r, g.grant(c, r, "approve", NOW), NOW, ok);
    expect(res).toMatchObject({ status: "refused", code: "IRREVERSIBLE_NEEDS_PASSKEY" });
  });
});

describe("BR-027: fromReceipts", () => {
  it("rebuilds the key ledger so a restart cannot replay a success or retry an unknown outcome", async () => {
    const g0 = new ActionGuard();
    const a = g0.grant(marketingContract, req(), "approve", NOW);
    const b = g0.grant(marketingContract, req({ idempotency_key: "key-2" }), "approve", NOW);
    const g = ActionGuard.fromReceipts([
      { action: { status: "logged_not_published" }, approval: { action: bindingOf(a) } },
      { action: { status: "uncertain" }, approval: { action: bindingOf(b) } },
      { action: { status: "refused_approval" }, approval: { action: bindingOf(b) } },
      { action: { status: "owner_rejected" }, approval: null },
    ]);
    expect(g.keyState("key-1")).toBe("succeeded");
    expect(g.keyState("key-2")).toBe("uncertain");
  });
});
