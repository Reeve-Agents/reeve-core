import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyReceiptExport, type VerifyOptions } from "../src/departments/index";
import { exportMarketingReceipts, marketingContract, serializeReceiptExport } from "../src/departments/marketing/index";
import { plantedReceiptDefects } from "../src/departments/receipt-audit";
import { buildVerifierPageHtml, coreScriptOfPage } from "../src/departments/receipt-verifier-page";
import { buildRichStore } from "./support/rich-store";

const root = resolve(__dirname, "..");
const verifierSource = readFileSync(resolve(root, "src/departments/receipt-verifier.ts"), "utf8");
const committed = readFileSync(resolve(root, "verifier/receipt-verifier.html"), "utf8");

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => { throw new Error("network is not allowed in tests"); });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

/** Runs the page's own checking code in a sandbox with only what a browser always has for it: TextEncoder. No fetch, no document, no require. */
function pageVerifier(html: string): (text: string, o?: VerifyOptions) => unknown {
  const sandbox: Record<string, unknown> = { TextEncoder };
  vm.createContext(sandbox);
  vm.runInContext(coreScriptOfPage(html), sandbox, { filename: "page-core.js" });
  const fn = vm.runInContext("verifyReceiptExport", sandbox) as (t: string, o?: unknown) => unknown;
  return (t, o) => JSON.parse(JSON.stringify(fn(t, o ?? {})));
}

describe("BR-029: offline verifier page", () => {
  it("the committed page is exactly what the build produces (no drift)", () => {
    expect(committed).toBe(buildVerifierPageHtml(verifierSource));
  });

  it("has no external load and no network API", () => {
    expect(committed).not.toMatch(/https?:\/\//i);
    expect(committed).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\s*\(|importScripts|\beval\s*\(|new Function/);
    expect(committed).not.toMatch(/\s(src|href)\s*=/i);
    expect(committed).not.toMatch(/<(link|iframe|img|object|embed|form)\b/i);
    expect(committed).toContain("default-src 'none'");
    expect(committed).not.toContain("connect-src");
    expect(committed).not.toContain("\u2014");
  });

  it("writes results with textContent only, never innerHTML", () => {
    expect(committed).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it("the page code and the library agree on the clean file, in every option", async () => {
    const text = serializeReceiptExport(exportMarketingReceipts((await buildRichStore()).receipts, marketingContract));
    const page = pageVerifier(committed);
    const head = JSON.parse(text).head_hash as string;
    for (const o of [{}, { expect_head: head }, { expect_head: "0".repeat(64) }, { expect_contract_hash: "1".repeat(64) }]) {
      expect(page(text, o)).toEqual(JSON.parse(JSON.stringify(verifyReceiptExport(text, o))));
    }
  });

  it("the page code and the library agree on every planted defect", async () => {
    const text = serializeReceiptExport(exportMarketingReceipts((await buildRichStore()).receipts, marketingContract));
    const page = pageVerifier(committed);
    for (const d of plantedReceiptDefects) {
      const m = d.mutate(JSON.parse(text))!;
      const fromPage = page(m.text, m.opts) as { ok: boolean; code?: string };
      expect(fromPage, d.id).toEqual(JSON.parse(JSON.stringify(verifyReceiptExport(m.text, m.opts))));
      expect(fromPage.ok, d.id).toBe(false);
      expect(fromPage.code, d.id).toBe(d.expect);
    }
  });

  it("a stale or edited page is detected by the drift test (the builder is deterministic)", () => {
    expect(buildVerifierPageHtml(verifierSource)).toBe(buildVerifierPageHtml(verifierSource));
    expect(buildVerifierPageHtml(verifierSource + "\n// edited")).not.toBe(committed);
  });
});
