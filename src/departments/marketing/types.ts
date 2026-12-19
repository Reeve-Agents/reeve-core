import { z } from "zod";

/** Everything the marketing department may know. Content may only use what is in here. */

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const Product = z.object({
  sku: z.string().min(1),
  name: z.string().min(1),
  price_idr: z.number().int().min(0),
  unit: z.string().min(1),
});
export type Product = z.infer<typeof Product>;

export const Offer = z.object({
  id: z.string().min(1),
  sku: z.string().min(1),
  kind: z.enum(["percent", "fixed_price"]),
  percent: z.number().int().min(1).max(90).optional(),
  price_idr: z.number().int().min(0).optional(),
  valid_from: IsoDate,
  valid_to: IsoDate,
  /** The only discount words a post for this offer may use. */
  wording_allowed: z.array(z.string()).min(1),
});
export type Offer = z.infer<typeof Offer>;

export const SaleRow = z.object({
  week_start: IsoDate,
  sku: z.string().min(1),
  units: z.number().int().min(0),
  revenue_idr: z.number().int().min(0),
});
export type SaleRow = z.infer<typeof SaleRow>;

export const MarketingInputs = z.object({
  business: z.object({ id: z.string(), name: z.string(), kind: z.enum(["kos", "minimarket"]), language: z.literal("id") }),
  catalogue: z.array(Product).min(1),
  approved_offers: z.array(Offer),
  sales: z.array(SaleRow),
  /** Facts the owner approved for use. A certification or superlative word is allowed only if it appears here. */
  facts: z.array(z.object({ id: z.string(), text: z.string() })),
  approved_links: z.array(z.string()),
  channels: z.object({ instagram: z.object({ max_chars: z.number().int().min(50) }) }),
  /** Closed placeholders: unknown data stays visible. */
  awaiting: z.array(z.string()).default([]),
});
export type MarketingInputs = z.infer<typeof MarketingInputs>;

export type SlotKind = "bestseller" | "fact" | "slow_mover" | "offer_card" | "weekly_recap";

export interface Slot {
  id: string;
  kind: SlotKind;
  /** Planned posting day, ISO date. */
  date: string;
  channel: "instagram";
  /** Products this post is about. */
  skus: string[];
  /** Offer this post may announce, when kind is offer_card. */
  offer_id?: string;
  /** Approved fact ids this post may use. */
  fact_ids: string[];
  /** Everything below is the closed list of what a draft may contain. Each entry points back to an input. */
  allowed_prices: Array<{ value: number; source: string }>;
  allowed_percents: Array<{ value: number; source: string }>;
  allowed_numbers: Array<{ value: number; source: string }>;
  allowed_dates: string[];
  /** Where in the inputs the plan took its data from. */
  evidence: string[];
  max_chars: number;
}

export interface WeekPlan {
  business_id: string;
  week_start: string;
  slots: Slot[];
  /** Unknown data stays visible as [AWAITING DATA: ...] and the matching slot is left out. */
  gaps: string[];
  /** Hash of the inputs the plan was made from. */
  input_hash: string;
}

export interface Draft {
  id: string;
  slot_id: string;
  text: string;
  /** Who wrote it: a model id or the template writer. */
  writer: string;
  attempt: number;
}

export type RuleKind = "boundary" | "policy" | "formula" | "logic" | "missing" | "safety";

export interface Issue {
  rule: string;
  kind: RuleKind;
  message: string;
}
