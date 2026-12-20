import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportMarketingReceipts, marketingContract, serializeReceiptExport } from "../src/departments/marketing/index";
import { buildRichStore } from "./support/rich-store";

const cli = resolve(__dirname, "../scripts/verify-receipts.mjs");
let dir = "";
let clean = "";
let head = "";

const run = (...args: string[]) => spawnSync(process.execPath, ["--no-warnings", cli, ...args], { encoding: "utf8" });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "reeve-cli-"));
  const text = serializeReceiptExport(exportMarketingReceipts((await buildRichStore()).receipts, marketingContract));
  head = JSON.parse(text).head_hash;
  clean = join(dir, "clean.json");
  writeFileSync(clean, text);
  const bad = JSON.parse(text);
  bad.receipts[2].usage.cost_idr += 1;
  writeFileSync(join(dir, "bad.json"), JSON.stringify(bad));
  writeFileSync(join(dir, "text.json"), "not json at all");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("BR-029: verify-receipts CLI", () => {
  it("exit 0 on a clean file", () => {
    const r = run(clean);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^OK:/);
  });
  it("exit 1 with the reason on a tampered file, in English or Indonesian", () => {
    const en = run(join(dir, "bad.json"));
    expect(en.status).toBe(1);
    expect(en.stderr).toMatch(/BROKEN \[CONTENT_HASH\] Receipt 3:/);
    const id = run(join(dir, "bad.json"), "--id");
    expect(id.status).toBe(1);
    expect(id.stderr).toMatch(/Struk 3:/);
  });
  it("exit 1 on a non-JSON file", () => {
    expect(run(join(dir, "text.json")).status).toBe(1);
  });
  it("--expect-head: right head passes, wrong head fails", () => {
    expect(run(clean, "--expect-head", head).status).toBe(0);
    expect(run(clean, "--expect-head", "f".repeat(64)).status).toBe(1);
  });
  it("--json prints one machine-readable verdict", () => {
    const r = run(clean, "--json");
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, receipt_count: 27 });
  });
  it("exit 2 on bad usage or a missing file", () => {
    expect(run().status).toBe(2);
    expect(run(join(dir, "nope.json")).status).toBe(2);
  });
});
