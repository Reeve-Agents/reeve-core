import { hashOf } from "../hash";
import type { MarketingInputs, Offer, Product, Slot, WeekPlan } from "./types";
import { addDays, dayOfWeek, extractNumbers, isIsoDate } from "./util";

/*
 * PLAN. A weekly calendar made from sales data, by plain code. It does not guess: every slot lists
 * the exact prices, percents, numbers and dates a post may contain, and where each came from.
 * Missing data leaves the slot out and writes an [AWAITING DATA: ...] line in `gaps`.
 */

export function discountedPrice(price: number, percent: number): number {
  return Math.round((price * (100 - percent)) / 100);
}

export function offerValidOn(offer: Offer, date: string): boolean {
  return offer.valid_from <= date && date <= offer.valid_to;
}

function weekUnits(inputs: MarketingInputs, weekStart: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of inputs.sales) if (r.week_start === weekStart) m.set(r.sku, (m.get(r.sku) ?? 0) + r.units);
  return m;
}

function numbersIn(text: string, source: string): Array<{ value: number; source: string }> {
  return extractNumbers(text).map((n) => ({ value: n.value, source }));
}

export function planWeek(inputs: MarketingInputs, weekStart: string): WeekPlan {
  if (!isIsoDate(weekStart) || dayOfWeek(weekStart) !== 1) throw new Error(`BAD_WEEK_START: ${weekStart} is not a Monday in YYYY-MM-DD form`);
  const bySku = new Map<string, Product>(inputs.catalogue.map((p) => [p.sku, p]));
  const gaps: string[] = [];
  const slots: Slot[] = [];
  const max = inputs.channels.instagram.max_chars;
  const dayOf = (offset: number) => addDays(weekStart, offset);

  // Last full week of sales before the planned week.
  const earlier = [...new Set(inputs.sales.map((r) => r.week_start))].filter((w) => w < weekStart).sort();
  const lastWeek = earlier[earlier.length - 1];
  const units = lastWeek ? weekUnits(inputs, lastWeek) : new Map<string, number>();
  const ranked = [...units.entries()].filter(([sku]) => bySku.has(sku)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  if (!lastWeek || ranked.length === 0) gaps.push(`[AWAITING DATA: sales rows for the week before ${weekStart}; sales-based posts are left out]`);

  const make = (kind: Slot["kind"], offset: number, skus: string[], extra: Partial<Slot> = {}): Slot => {
    const date = dayOf(offset);
    const prices: Slot["allowed_prices"] = [];
    const numbers: Slot["allowed_numbers"] = [];
    const evidence: string[] = [];
    for (const sku of skus) {
      const p = bySku.get(sku);
      if (!p) continue;
      prices.push({ value: p.price_idr, source: `catalogue.${sku}.price_idr` });
      numbers.push(...numbersIn(p.name, `catalogue.${sku}.name`));
      evidence.push(`catalogue.${sku}`);
      const u = lastWeek ? units.get(sku) : undefined;
      if (u !== undefined && lastWeek) {
        numbers.push({ value: u, source: `sales[${lastWeek}].${sku}.units` });
        evidence.push(`sales[${lastWeek}].${sku}`);
      }
    }
    return {
      id: `${inputs.business.id}:${date}:${kind}`,
      kind,
      date,
      channel: "instagram",
      skus,
      fact_ids: [],
      allowed_prices: prices,
      allowed_percents: [],
      allowed_numbers: numbers,
      allowed_dates: [date],
      evidence,
      max_chars: max,
      ...extra,
    };
  };

  // Monday: the best seller of last week.
  const top = ranked[0];
  if (top) slots.push(make("bestseller", 0, [top[0]]));

  // Tuesday: one approved fact.
  const fact = inputs.facts[0];
  if (fact) {
    const s = make("fact", 1, [], { fact_ids: [fact.id], evidence: [`facts.${fact.id}`] });
    s.allowed_numbers.push(...numbersIn(fact.text, `facts.${fact.id}`));
    slots.push(s);
  } else {
    gaps.push("[AWAITING DATA: approved facts for the fact post; the Tuesday slot is left out]");
  }

  // Thursday: the slowest seller, shown without any discount.
  const slow = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;
  if (slow && top && slow[0] !== top[0]) slots.push(make("slow_mover", 3, [slow[0]]));

  // Friday or Saturday: an approved offer, only on a day it is valid.
  for (const offset of [4, 5]) {
    const date = dayOf(offset);
    const offer = inputs.approved_offers.find((o) => offerValidOn(o, date) && bySku.has(o.sku));
    if (!offer) continue;
    const p = bySku.get(offer.sku) as Product;
    const s = make("offer_card", offset, [offer.sku], { offer_id: offer.id });
    s.evidence.push(`approved_offers.${offer.id}`);
    s.allowed_dates.push(offer.valid_from, offer.valid_to);
    if (offer.kind === "percent" && offer.percent !== undefined) {
      const after = discountedPrice(p.price_idr, offer.percent);
      s.allowed_percents.push({ value: offer.percent, source: `approved_offers.${offer.id}.percent` });
      s.allowed_prices.push({ value: after, source: `derived: ${p.sku}.price_idr x (100 - ${offer.percent}) / 100` });
      s.allowed_prices.push({ value: p.price_idr - after, source: `derived: ${p.sku}.price_idr - discounted price` });
    } else if (offer.kind === "fixed_price" && offer.price_idr !== undefined) {
      s.allowed_prices.push({ value: offer.price_idr, source: `approved_offers.${offer.id}.price_idr` });
    } else {
      gaps.push(`[AWAITING DATA: offer ${offer.id} has no percent or price; its slot is left out]`);
      continue;
    }
    slots.push(s);
    break;
  }

  // Sunday: a recap of last week, from sales numbers only.
  const recap = ranked.slice(0, 3).map(([sku]) => sku);
  if (recap.length >= 2) slots.push(make("weekly_recap", 6, recap, { allowed_dates: [dayOf(6)] }));

  return { business_id: inputs.business.id, week_start: weekStart, slots, gaps, input_hash: hashOf(inputs) };
}
