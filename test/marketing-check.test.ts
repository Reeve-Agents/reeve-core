import { describe, expect, it } from "vitest";
import kosJson from "../fixtures/marketing/kos-melati.json" with { type: "json" };
import mmJson from "../fixtures/marketing/minimarket-berkah.json" with { type: "json" };
import { MarketingInputs, auditChecker, checkDraft, planWeek, plantedDefects, renderTemplate, rules } from "../src/departments/marketing/index";

const fixtures = [
  { name: "kos", inputs: MarketingInputs.parse(kosJson) },
  { name: "minimarket", inputs: MarketingInputs.parse(mmJson) },
];

describe("BR-025: checker on clean template text", () => {
  for (const { name, inputs } of fixtures) {
    for (const slot of planWeek(inputs, "2026-12-21").slots) {
      it(`${name} ${slot.kind}: passes every rule`, () => {
        const text = renderTemplate(slot, inputs);
        const r = checkDraft(text, slot, inputs);
        expect(r.issues).toEqual([]);
        expect(r.passed).toBe(true);
        expect(r.rules_run.length).toBe(rules.length);
      });
    }
  }
});

describe("BR-025: planted-defect audit", () => {
  for (const { name, inputs } of fixtures) {
    for (const slot of planWeek(inputs, "2026-12-21").slots) {
      it(`${name} ${slot.kind}: no planted defect survives`, () => {
        const clean = renderTemplate(slot, inputs);
        const a = auditChecker(clean, slot, inputs);
        expect(a.clean_ok).toBe(true);
        expect(a.survivors).toEqual([]);
        expect(a.total).toBeGreaterThan(8);
        expect(a.caught.length + a.skipped.length).toBe(plantedDefects.length);
      });
    }
  }

  it("the defect list covers every kind of defect the checker is meant to catch", () => {
    const kinds = new Set(plantedDefects.map((d) => d.kind));
    for (const k of ["boundary", "policy", "formula", "missing", "safety"]) expect(kinds.has(k as never)).toBe(true);
    expect(plantedDefects.length).toBeGreaterThanOrEqual(15);
    // Every defect is exercised at least once across the two fixtures.
    const exercised = new Set<string>();
    for (const { inputs } of fixtures) {
      for (const slot of planWeek(inputs, "2026-12-21").slots) {
        const a = auditChecker(renderTemplate(slot, inputs), slot, inputs);
        for (const id of a.caught) exercised.add(id);
      }
    }
    expect([...exercised].sort()).toEqual(plantedDefects.map((d) => d.id).sort());
  });

  it("a weakened checker shows survivors, so the audit can fail", () => {
    const { inputs } = fixtures[1]!;
    const slot = planWeek(inputs, "2026-12-21").slots.find((s) => s.kind === "offer_card")!;
    const clean = renderTemplate(slot, inputs);
    const weak = auditChecker(clean, slot, inputs, { disable: ["PERCENT_NOT_TRACED", "PRICE_NOT_IN_INPUTS", "HEALTH_CLAIM"] });
    expect(weak.survivors).toEqual(expect.arrayContaining(["invented_percent", "price_off_by_one", "price_not_in_inputs", "health_claim"]));
  });
});

describe("BR-025: named claim rules", () => {
  const { inputs } = fixtures[1]!;
  const plan = planWeek(inputs, "2026-12-21");
  const offer = plan.slots.find((s) => s.kind === "offer_card")!;
  const bestseller = plan.slots.find((s) => s.kind === "bestseller")!;
  const ruleNames = (text: string, slot = bestseller) => checkDraft(text, slot, inputs).issues.map((i) => i.rule);

  it("rejects an invented discount", () => {
    expect(ruleNames("Mi Instan Goreng diskon 30% hari ini, Rp3.500.")).toEqual(expect.arrayContaining(["DISCOUNT_NOT_APPROVED", "PERCENT_NOT_TRACED"]));
  });
  it("rejects a price that is not in the inputs", () => {
    expect(ruleNames("Mi Instan Goreng cuma Rp2.900 per bungkus.")).toContain("PRICE_NOT_IN_INPUTS");
    expect(ruleNames("Mi Instan Goreng cuma 2,9 rb per bungkus.")).toContain("PRICE_NOT_IN_INPUTS");
  });
  it("rejects health claims and unbacked superlatives or certifications", () => {
    expect(ruleNames("Mi Instan Goreng Rp3.500, menyembuhkan maag.")).toContain("HEALTH_CLAIM");
    expect(ruleNames("Mi Instan Goreng Rp3.500, termurah di kota.")).toContain("GATED_CLAIM");
    expect(ruleNames("Mi Instan Goreng Rp3.500, sudah BPOM dan halal.")).toContain("GATED_CLAIM");
  });
  it("rejects a sales number that is not in the sales data", () => {
    expect(ruleNames("Mi Instan Goreng Rp3.500, terjual 999 bungkus.")).toContain("NUMBER_NOT_TRACED");
  });
  it("rejects a promo that is outside its dates", () => {
    const text = "Promo: Teh Kotak 250ml hanya Rp3.500 (harga normal Rp4.500). Berlaku 26 Desember 2026 sampai 31 Desember 2026.";
    expect(ruleNames(text, offer)).toContain("DATE_NOT_TRACED");
  });
  it("accepts the exact allowed wording for the offer", () => {
    expect(ruleNames("Promo: Teh Kotak 250ml hanya Rp3.500 (harga normal Rp4.500). Berlaku 26 Desember 2026 sampai 27 Desember 2026.", offer)).toEqual([]);
  });
  it("the length limit is a boundary: at the limit passes, one over fails", () => {
    const base = renderTemplate(bestseller, inputs);
    const at = base + "!".repeat(bestseller.max_chars - base.length);
    expect(at.length).toBe(bestseller.max_chars);
    expect(checkDraft(at, bestseller, inputs).issues.map((i) => i.rule)).not.toContain("LENGTH_EXCEEDED");
    expect(ruleNames(at + "!")).toContain("LENGTH_EXCEEDED");
  });
  it("rejects empty text and leftover placeholders", () => {
    expect(ruleNames("   ")).toContain("MISSING_TEXT");
    expect(ruleNames("Mi Instan Goreng Rp3.500 [AWAITING DATA: stok]")).toContain("UNRESOLVED_PLACEHOLDER");
  });
});
