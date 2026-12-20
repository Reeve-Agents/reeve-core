import { describe, expect, it } from "vitest";
import kosJson from "../fixtures/marketing/kos-melati.json" with { type: "json" };
import mmJson from "../fixtures/marketing/minimarket-berkah.json" with { type: "json" };
import { MarketingInputs, discountedPrice, offerValidOn, planWeek } from "../src/departments/marketing/index";

const kos = MarketingInputs.parse(kosJson);
const mm = MarketingInputs.parse(mmJson);

describe("BR-024: marketing fixtures", () => {
  it("are made-up example businesses with no contact data", () => {
    const text = JSON.stringify([kosJson, mmJson]);
    expect(text).not.toMatch(/@/);
    expect(text).not.toMatch(/\b0?8\d{2}[-\s]?\d{3,4}[-\s]?\d{3,4}\b/);
    expect(text).not.toMatch(/https?:\/\//);
    expect(kos.business.kind).toBe("kos");
    expect(mm.business.kind).toBe("minimarket");
  });
});

describe("BR-024: planWeek", () => {
  it("builds a five-slot week from the last full sales week", () => {
    const plan = planWeek(kos, "2026-12-21");
    expect(plan.slots.map((s) => s.kind)).toEqual(["bestseller", "fact", "slow_mover", "offer_card", "weekly_recap"]);
    expect(plan.slots.map((s) => s.date)).toEqual(["2026-12-21", "2026-12-22", "2026-12-24", "2026-12-25", "2026-12-27"]);
    expect(plan.gaps).toEqual([]);
    // Laundry sold most in the week of 2026-12-14 (11 units) and Kamar Standar least (4).
    expect(plan.slots[0]!.skus).toEqual(["KOS-LDR"]);
    expect(plan.slots[2]!.skus).toEqual(["KOS-STD"]);
  });

  it("puts a one-weekend offer on the Saturday slot and allows only derived numbers", () => {
    const plan = planWeek(mm, "2026-12-21");
    const offer = plan.slots.find((s) => s.kind === "offer_card")!;
    expect(offer.date).toBe("2026-12-26");
    expect(offer.offer_id).toBe("offer-teh-akhir-pekan");
    expect(offer.allowed_prices.map((p) => p.value)).toContain(3500);
    expect(offer.allowed_prices.map((p) => p.value)).toContain(4500);
    const kosOffer = planWeek(kos, "2026-12-21").slots.find((s) => s.kind === "offer_card")!;
    expect(kosOffer.allowed_prices.map((p) => p.value)).toContain(1080000);
    expect(kosOffer.allowed_percents.map((p) => p.value)).toEqual([10]);
  });

  it("every allowed number has a source, so a number in a post can be traced", () => {
    for (const inputs of [kos, mm]) {
      for (const s of planWeek(inputs, "2026-12-21").slots) {
        for (const n of [...s.allowed_prices, ...s.allowed_percents, ...s.allowed_numbers]) expect(n.source.length).toBeGreaterThan(0);
      }
    }
  });

  it("is deterministic and its input hash changes when the data changes", () => {
    const a = planWeek(kos, "2026-12-21");
    expect(planWeek(kos, "2026-12-21")).toEqual(a);
    const changed = structuredClone(kos);
    changed.catalogue[0]!.price_idr += 1;
    expect(planWeek(changed, "2026-12-21").input_hash).not.toBe(a.input_hash);
  });

  it("rejects a week that does not start on Monday", () => {
    expect(() => planWeek(kos, "2026-12-22")).toThrow(/BAD_WEEK_START/);
  });

  it("writes a gap as [AWAITING DATA] instead of inventing a slot", () => {
    const noFacts = structuredClone(kos);
    noFacts.facts = [];
    const plan = planWeek(noFacts, "2026-12-21");
    expect(plan.slots.some((s) => s.kind === "fact")).toBe(false);
    expect(plan.gaps.length).toBeGreaterThan(0);
    for (const g of plan.gaps) expect(g).toMatch(/^\[AWAITING DATA: .+\]$/);
  });

  it("skips the offer slot when the offer is not valid that week", () => {
    const old = structuredClone(mm);
    old.approved_offers[0]!.valid_from = "2026-01-01";
    old.approved_offers[0]!.valid_to = "2026-01-02";
    const plan = planWeek(old, "2026-12-21");
    expect(plan.slots.some((s) => s.kind === "offer_card")).toBe(false);
    // No valid offer is not missing data, so it is not a gap: the plan simply has no offer post.
    expect(plan.slots.map((s) => s.kind)).toEqual(["bestseller", "fact", "slow_mover", "weekly_recap"]);
  });
});

describe("BR-024: offer helpers", () => {
  it("rounds the discounted price down to whole rupiah and checks dates inclusively", () => {
    expect(discountedPrice(1200000, 10)).toBe(1080000);
    expect(discountedPrice(4500, 15)).toBe(3825);
    const offer = mm.approved_offers[0]!;
    expect(offerValidOn(offer, "2026-12-26")).toBe(true);
    expect(offerValidOn(offer, "2026-12-27")).toBe(true);
    expect(offerValidOn(offer, "2026-12-28")).toBe(false);
    expect(offerValidOn(offer, "2026-12-25")).toBe(false);
  });
});
