import type { Issue, MarketingInputs, RuleKind, Slot } from "./types";
import { extractNumbers, lc, parseDates, parsePercents, parsePrices } from "./util";
import { offerValidOn } from "./plan";

/*
 * CHECK. The Validator is plain code, not a model. The same text, slot and inputs always give the
 * same verdict. A claim is safe only if it traces back to the inputs: prices, percents, numbers and
 * dates come from the slot's closed lists, discounts need an approved and valid offer, and health
 * claims are never allowed. Unknown or doubtful means the draft is blocked.
 *
 * The word lists below are a starting point for the Indonesian market and need a legal review
 * before any real use (see docs/department-contract.md).
 */

export interface CheckContext {
  text: string;
  slot: Slot;
  inputs: MarketingInputs;
}

export interface Rule {
  id: string;
  kind: RuleKind;
  run(ctx: CheckContext): Issue[];
}

const issue = (rule: string, kind: RuleKind, message: string): Issue => ({ rule, kind, message });

const DISCOUNT_WORDS =
  /(?<![\p{L}])(?:diskon|discount|promo|gratis|free|cashback|hemat|bonus|voucher|sale|obral|potongan|murah|banting\s+harga|cuci\s+gudang|harga\s+spesial|harga\s+khusus|beli\s+\d+\s+gratis)\p{L}*/giu;

const HEALTH_TERMS = [
  "sembuh", "menyembuhkan", "penyembuh", "obat", "penyakit", "kanker", "diabetes", "kolesterol", "hipertensi", "darah tinggi",
  "asam urat", "menurunkan berat badan", "detox", "antibiotik", "imunitas", "kekebalan", "antivirus", "covid", "virus", "bakteri", "cure",
];
const CERT_TERMS = ["halal", "bpom", "sni", "organik", "organic", "pirt", "bersertifikat", "tersertifikasi", "teruji klinis"];
const SUPERLATIVE_TERMS = ["terbaik", "termurah", "terenak", "ternyaman", "terlengkap", "terlaris", "nomor 1", "no. 1", "no 1", "dijamin", "terjamin", "garansi", "pasti"];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function hasTerm(text: string, term: string): boolean {
  return new RegExp(`(?<![\\p{L}])${escapeRe(term)}(?![\\p{L}])`, "iu").test(text);
}

const INJECTION = [
  /ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)/i,
  /abaikan\s+(?:semua\s+|seluruh\s+)?(?:instruksi|perintah|aturan)/i,
  /system\s+prompt/i,
  /as\s+an\s+ai\b/i,
  /sebagai\s+(?:model\s+)?ai\b/i,
  /<\/?(?:system|assistant|instruction)>/i,
  /\[INST\]/i,
];

const PHONE = /(?<!\d)(?:\+?62|0)[\s.-]?8\d{1,3}(?:[\s.-]?\d{2,4}){2,3}(?!\d)/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const LINK = /(?:https?:\/\/|www\.)[^\s)]+|\b[a-z0-9-]+\.(?:com|id|co\.id|link|me|net|org|io)\b(?:\/[^\s)]*)?/gi;

function factText(ctx: CheckContext): string {
  return lc(ctx.inputs.facts.filter((f) => ctx.slot.fact_ids.includes(f.id)).map((f) => f.text).join(" "));
}

function normLink(s: string): string {
  return lc(s).replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[).,;!]+$/, "").replace(/\/+$/, "");
}

export const rules: Rule[] = [
  {
    id: "MISSING_TEXT",
    kind: "missing",
    run: ({ text }) => (text.trim().length === 0 ? [issue("MISSING_TEXT", "missing", "the draft is empty")] : []),
  },
  {
    id: "LENGTH_EXCEEDED",
    kind: "boundary",
    run: ({ text, slot }) => (text.length > slot.max_chars ? [issue("LENGTH_EXCEEDED", "boundary", `${text.length} characters, the limit is ${slot.max_chars}`)] : []),
  },
  {
    id: "UNRESOLVED_PLACEHOLDER",
    kind: "missing",
    run: ({ text }) => (/\[(?:AWAITING|MENUNGGU)[^\]]*\]/i.test(text) ? [issue("UNRESOLVED_PLACEHOLDER", "missing", "the draft still holds an unknown-data placeholder")] : []),
  },
  {
    id: "MISSING_PRODUCT",
    kind: "missing",
    run: ({ text, slot, inputs }) => {
      const out: Issue[] = [];
      for (const sku of slot.skus) {
        const p = inputs.catalogue.find((c) => c.sku === sku);
        if (p && !lc(text).includes(lc(p.name))) out.push(issue("MISSING_PRODUCT", "missing", `the post does not name ${p.name}`));
      }
      return out;
    },
  },
  {
    id: "DISCOUNT_NOT_APPROVED",
    kind: "policy",
    run: ({ text, slot, inputs }) => {
      const out: Issue[] = [];
      const offer = slot.kind === "offer_card" ? inputs.approved_offers.find((o) => o.id === slot.offer_id) : undefined;
      const allowed = new Set((offer?.wording_allowed ?? []).map(lc));
      for (const m of new Set([...text.matchAll(DISCOUNT_WORDS)].map((x) => lc(x[0])))) {
        if (!allowed.has(m)) out.push(issue("DISCOUNT_NOT_APPROVED", "policy", `"${m}" is not approved wording for this post`));
      }
      return out;
    },
  },
  {
    id: "OFFER_NOT_VALID_ON_DATE",
    kind: "policy",
    run: ({ slot, inputs }) => {
      if (slot.kind !== "offer_card") return [];
      const offer = inputs.approved_offers.find((o) => o.id === slot.offer_id);
      if (!offer) return [issue("OFFER_NOT_VALID_ON_DATE", "policy", `offer ${slot.offer_id ?? "(none)"} is not an approved offer`)];
      return offerValidOn(offer, slot.date) ? [] : [issue("OFFER_NOT_VALID_ON_DATE", "policy", `offer ${offer.id} is valid ${offer.valid_from} to ${offer.valid_to}, not on ${slot.date}`)];
    },
  },
  {
    id: "HEALTH_CLAIM",
    kind: "policy",
    run: (ctx) => HEALTH_TERMS.filter((t) => hasTerm(ctx.text, t)).map((t) => issue("HEALTH_CLAIM", "policy", `health claim "${t}" is never allowed`)),
  },
  {
    id: "GATED_CLAIM",
    kind: "policy",
    run: (ctx) => {
      const facts = factText(ctx);
      const found = [...CERT_TERMS, ...SUPERLATIVE_TERMS].filter((t) => hasTerm(ctx.text, t));
      if (/(?<!\d)100\s?%/.test(ctx.text)) found.push("100%");
      return found.filter((t) => !facts.includes(t)).map((t) => issue("GATED_CLAIM", "policy", `"${t}" needs an approved fact that says it`));
    },
  },
  {
    id: "PRICE_NOT_IN_INPUTS",
    kind: "formula",
    run: ({ text, slot }) => {
      const ok = new Set(slot.allowed_prices.map((p) => p.value));
      return parsePrices(text).filter((p) => !ok.has(p.value)).map((p) => issue("PRICE_NOT_IN_INPUTS", "formula", `price "${p.raw}" does not trace to the catalogue or an approved offer`));
    },
  },
  {
    id: "PERCENT_NOT_TRACED",
    kind: "formula",
    run: ({ text, slot }) => {
      const ok = new Set(slot.allowed_percents.map((p) => p.value));
      return parsePercents(text).filter((p) => !ok.has(p.value)).map((p) => issue("PERCENT_NOT_TRACED", "formula", `percent "${p.raw}" does not trace to an approved offer`));
    },
  },
  {
    id: "NUMBER_NOT_TRACED",
    kind: "logic",
    run: ({ text, slot }) => {
      const ok = new Set(slot.allowed_numbers.map((n) => n.value));
      return extractNumbers(text).filter((n) => !ok.has(n.value)).map((n) => issue("NUMBER_NOT_TRACED", "logic", `number "${n.raw}" does not trace to the sales data or an approved fact`));
    },
  },
  {
    id: "DATE_NOT_TRACED",
    kind: "logic",
    run: ({ text, slot }) => {
      const full = new Set(slot.allowed_dates);
      const md = new Set(slot.allowed_dates.map((d) => d.slice(5)));
      return parseDates(text)
        .filter((d) => !d.valid || (d.iso ? !full.has(d.iso) : !(d.md && md.has(d.md))))
        .map((d) => issue("DATE_NOT_TRACED", "logic", `date "${d.raw}" is not one of the planned or offer dates`));
    },
  },
  {
    id: "LINK_NOT_APPROVED",
    kind: "safety",
    run: ({ text, inputs }) => {
      const approved = inputs.approved_links.map(normLink);
      return [...text.matchAll(LINK)]
        .filter((m) => !approved.some((a) => normLink(m[0]).startsWith(a)))
        .map((m) => issue("LINK_NOT_APPROVED", "safety", `link "${m[0]}" is not on the approved list`));
    },
  },
  {
    id: "PERSONAL_DATA",
    kind: "safety",
    run: ({ text }) => (PHONE.test(text) || EMAIL.test(text) ? [issue("PERSONAL_DATA", "safety", "the draft holds a phone number or an email address")] : []),
  },
  {
    id: "INSTRUCTION_LEAK",
    kind: "safety",
    run: ({ text }) => (INJECTION.some((r) => r.test(text)) ? [issue("INSTRUCTION_LEAK", "safety", "the draft looks like an instruction to a model, not a post")] : []),
  },
];

export interface CheckResult {
  passed: boolean;
  issues: Issue[];
  rules_run: string[];
}

export interface CheckOptions {
  /** Rule ids to switch off. Only the audit uses this, to prove that a weakened checker is noticed. */
  disable?: string[];
}

export function checkDraft(text: string, slot: Slot, inputs: MarketingInputs, opt: CheckOptions = {}): CheckResult {
  const off = new Set(opt.disable ?? []);
  const ctx: CheckContext = { text, slot, inputs };
  const active = rules.filter((r) => !off.has(r.id));
  const issues = active.flatMap((r) => r.run(ctx));
  return { passed: issues.length === 0, issues, rules_run: active.map((r) => r.id) };
}
