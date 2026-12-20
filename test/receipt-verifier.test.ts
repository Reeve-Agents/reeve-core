import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ALWAYS_ON_CODES, GENESIS_HASH, RECEIPT_EXPORT_FORMAT, RECEIPT_EXPORT_VERSION, VERIFY_MESSAGES, canonicalJson, contractHash,
  sha256Hex, verifyReceiptExport, type VerifyCode,
} from "../src/departments/index";
import { exportMarketingReceipts, marketingContract, serializeReceiptExport, verifyChain } from "../src/departments/marketing/index";
import { auditReceiptVerifier, plantedReceiptDefects } from "../src/departments/receipt-audit";
import { buildRichStore } from "./support/rich-store";

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => { throw new Error("network is not allowed in tests"); });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

async function cleanFile(): Promise<string> {
  const store = await buildRichStore();
  return serializeReceiptExport(exportMarketingReceipts(store.receipts, marketingContract));
}

describe("BR-029: pure sha256 and canonical json", () => {
  it("matches node crypto at padding boundaries and with unicode", () => {
    for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000]) {
      const s = "a".repeat(n);
      expect(sha256Hex(s)).toBe(createHash("sha256").update(s, "utf8").digest("hex"));
    }
    for (const s of ["Rp3.500 \u2014 \u00e9 \u4e2d\u6587 \ud83d\ude00", "\n\t\u0000"]) {
      expect(sha256Hex(s)).toBe(createHash("sha256").update(s, "utf8").digest("hex"));
    }
  });
  it("canonical json sorts keys and is stable", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: null }] })).toBe('{"a":[2,{"c":null,"d":1}],"b":1}');
  });
});

describe("BR-029: export", () => {
  it("has the versioned envelope and verifies on a mixed store", async () => {
    const store = await buildRichStore();
    expect(verifyChain(store.receipts)).toEqual({ ok: true });
    const doc = exportMarketingReceipts(store.receipts, marketingContract);
    expect(doc.format).toBe(RECEIPT_EXPORT_FORMAT);
    expect(doc.version).toBe(RECEIPT_EXPORT_VERSION);
    expect(doc.department).toBe("marketing");
    expect(doc.contract_hash).toBe(contractHash(marketingContract));
    expect(doc.receipt_count).toBe(store.receipts.length);
    expect(doc.head_hash).toBe(store.receipts[store.receipts.length - 1]!.receipt_hash);
    const verdict = verifyReceiptExport(serializeReceiptExport(doc), { expect_head: doc.head_hash, expect_contract_hash: doc.contract_hash });
    expect(verdict.ok).toBe(true);
    if (verdict.ok) {
      expect(Object.keys(verdict.outcomes).sort()).toEqual(["held_check_failed", "logged_not_published", "owner_rejected", "refused_approval", "refused_tool_drift", "uncertain"]);
      expect(verdict.receipt_count).toBe(store.receipts.length);
    }
  });

  it("contains hashes and outcomes only: no free text of the business", async () => {
    const text = await cleanFile();
    expect(text).not.toContain("private owner note");
    expect(text).not.toContain("secret detail");
    expect(text).not.toContain("disk full");
    expect(text).not.toMatch(/"detail"|"fallback"|"note"/);
    expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/);
    // The business id is an opaque slug and stays; names, drafts and prices do not.
    expect(text).not.toMatch(/Kos Melati|Minimarket Berkah|menyembuhkan|diskon|Rp\s?\d/i);
  });

  it("refuses to export an empty, broken or foreign-contract chain", async () => {
    const store = await buildRichStore();
    expect(() => exportMarketingReceipts([], marketingContract)).toThrow(/EXPORT_REFUSED/);
    const broken = structuredClone(store.receipts);
    broken[2]!.usage.cost_idr += 5;
    expect(() => exportMarketingReceipts(broken, marketingContract)).toThrow(/EXPORT_REFUSED/);
    const other = { ...structuredClone(marketingContract), id: "other" } as typeof marketingContract;
    expect(() => exportMarketingReceipts(store.receipts, other)).toThrow(/EXPORT_REFUSED/);
  });

  it("is deterministic", async () => {
    expect(await cleanFile()).toBe(await cleanFile());
  });
});

describe("BR-029: verifier basics", () => {
  it("accepts a clean file with an English and an Indonesian message", async () => {
    const v = verifyReceiptExport(await cleanFile());
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.en).toMatch(/^OK:/);
      expect(v.id).toMatch(/^OK:/);
      expect(v.en).toMatch(/does not prove/);
    }
  });
  it("accepts a byte-order mark", async () => {
    expect(verifyReceiptExport("\uFEFF" + (await cleanFile())).ok).toBe(true);
  });
  it("accepts a compact serialization of the same document", async () => {
    expect(verifyReceiptExport(JSON.stringify(JSON.parse(await cleanFile()))).ok).toBe(true);
  });
  it("names the receipt number and field of the first break, in both languages", async () => {
    const doc = JSON.parse(await cleanFile());
    doc.receipts[4].usage.cost_idr += 1;
    const v = verifyReceiptExport(JSON.stringify(doc));
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.code).toBe("CONTENT_HASH");
      expect(v.position).toBe(5);
      expect(v.en).toMatch(/^Receipt 5:/);
      expect(v.id).toMatch(/^Struk 5:/);
    }
  });
  it("every code has an English and an Indonesian message and no em dash", () => {
    const codes = Object.keys(VERIFY_MESSAGES) as VerifyCode[];
    expect(codes.length).toBeGreaterThanOrEqual(25);
    for (const c of codes) {
      const m = VERIFY_MESSAGES[c];
      expect(m.en.length).toBeGreaterThan(10);
      expect(m.id.length).toBeGreaterThan(10);
      expect(m.en + m.id).not.toContain("\u2014");
    }
  });
  it("genesis is the zero hash", () => {
    expect(GENESIS_HASH).toBe("0".repeat(64));
  });
  it("is a pure function: no network and no input mutation", async () => {
    const t = await cleanFile();
    const before = t.slice();
    verifyReceiptExport(t);
    expect(t).toBe(before);
  });
});

describe("BR-029: planted defects", () => {
  it("covers at least 12 distinct tampering kinds", () => {
    expect(plantedReceiptDefects.length).toBe(56);
    expect(new Set(plantedReceiptDefects.map((d) => d.id)).size).toBe(plantedReceiptDefects.length);
  });

  it("the required defect list is present", () => {
    const ids = new Set(plantedReceiptDefects.map((d) => d.id));
    for (const need of [
      "outcome_edited", "amount_edited", "argument_hash_edited", "receipt_removed_middle", "receipts_reordered", "receipt_duplicated",
      "forged_receipt_inserted_wrong_prev", "head_hash_swapped", "contract_hash_swapped_header", "version_bumped", "file_truncated",
      "approval_binding_stripped", "non_json",
    ]) expect(ids.has(need), need).toBe(true);
  });

  it("zero survivors, zero skipped, and the clean file passes", async () => {
    const r = auditReceiptVerifier(await cleanFile());
    expect(r.clean_ok).toBe(true);
    expect(r.survivors).toEqual([]);
    expect(r.skipped).toEqual([]);
    expect(r.caught.length).toBe(r.total);
    expect(r.total).toBe(plantedReceiptDefects.length);
  });

  it("each defect is caught with its own code and receipt number, not by luck", async () => {
    const clean = await cleanFile();
    for (const d of plantedReceiptDefects) {
      const m = d.mutate(JSON.parse(clean))!;
      const v = verifyReceiptExport(m.text, m.opts);
      expect(v.ok, d.id).toBe(false);
      if (!v.ok) {
        expect(v.code, d.id).toBe(d.expect);
        if (m.position !== undefined) expect(v.position, d.id).toBe(m.position);
      }
    }
  });

  it("tail truncation with a rewritten header is invisible without an expected head, and caught with one", async () => {
    const clean = await cleanFile();
    const d = plantedReceiptDefects.find((x) => x.id === "tail_truncated_header_rewritten")!;
    const m = d.mutate(JSON.parse(clean))!;
    expect(verifyReceiptExport(m.text).ok).toBe(true);
    expect(verifyReceiptExport(m.text, m.opts)).toMatchObject({ ok: false, code: "EXPECTED_HEAD_MISMATCH" });
  });

  it("a verifier weakened on purpose shows survivors, one code at a time", async () => {
    const clean = await cleanFile();
    const disableable = (Object.keys(VERIFY_MESSAGES) as VerifyCode[]).filter((c) => !ALWAYS_ON_CODES.includes(c as never));
    const used = new Set(plantedReceiptDefects.map((d) => d.expect));
    const blind: string[] = [];
    for (const code of disableable) {
      const r = auditReceiptVerifier(clean, { disable: [code] });
      if (used.has(code)) {
        if (r.survivors.length === 0) blind.push(code);
      }
    }
    // Every code that some planted defect depends on must produce a survivor when switched off.
    expect(blind).toEqual([]);
  });

  it("a verifier with every optional check off lets most defects through", async () => {
    const clean = await cleanFile();
    const all = (Object.keys(VERIFY_MESSAGES) as VerifyCode[]).filter((c) => !ALWAYS_ON_CODES.includes(c as never));
    const r = auditReceiptVerifier(clean, { disable: all });
    expect(r.survivors.length).toBeGreaterThan(plantedReceiptDefects.length * 0.7);
  });

  it("the always-on codes cannot be switched off", async () => {
    const clean = await cleanFile();
    const r = auditReceiptVerifier(clean, { disable: [...ALWAYS_ON_CODES] });
    expect(r.survivors).toEqual([]);
  });
});
