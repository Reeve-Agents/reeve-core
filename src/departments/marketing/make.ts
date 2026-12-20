import { hashOf } from "../hash";
import type { CostGate } from "../cost-gate";
import type { Draft, Issue, MarketingInputs, Slot } from "./types";
import { discountedPrice } from "./plan";
import { fmtDate, formatIdr } from "./util";

/*
 * MAKE. The Worker writes a draft for one slot. A model Worker is an optional extra: it is asked
 * only after the cost gate says yes, and any refusal or error falls back to the template writer,
 * which is plain code and costs nothing. The checker, not the writer, decides if the text is safe.
 */

export interface WriterRequest {
  slot: Slot;
  inputs: MarketingInputs;
  /** Issues from the last check, given back to the writer on the one allowed retry. */
  feedback: Issue[];
  attempt: number;
}

export interface WriterResult {
  text: string;
  usage: { input_tokens: number; output_tokens: number };
}

export interface Writer {
  id: string;
  /** null for code writers. A model id means the call costs money and goes through the gate. */
  model: string | null;
  provider: string;
  /** Price in rupiah for this request, or null when unknown. Unknown means refused. */
  estimateIdr(req: WriterRequest): number | null;
  write(req: WriterRequest): Promise<WriterResult>;
}

function capitalize(s: string): string {
  return s.length === 0 ? s : s[0]!.toLocaleUpperCase("id-ID") + s.slice(1);
}

/** Deterministic text for a slot. Uses only the numbers and words the plan already allows. */
export function renderTemplate(slot: Slot, inputs: MarketingInputs): string {
  const biz = inputs.business;
  const product = (sku: string) => inputs.catalogue.find((p) => p.sku === sku);
  const units = (sku: string) => slot.allowed_numbers.find((n) => n.source.endsWith(`.${sku}.units`))?.value;
  const sold = (sku: string) => {
    const u = units(sku);
    const p = product(sku);
    if (u === undefined || !p) return "";
    return biz.kind === "kos" ? `dipesan ${u} kali` : `terjual ${u} ${p.unit}`;
  };
  const first = slot.skus[0] ? product(slot.skus[0]) : undefined;

  switch (slot.kind) {
    case "bestseller":
      if (!first) return "";
      return `${first.name} jadi pilihan terbanyak pekan lalu, ${sold(first.sku)}. Harga ${formatIdr(first.price_idr)} per ${first.unit}. Mampir ke ${biz.name}.`;
    case "fact": {
      const f = inputs.facts.find((x) => x.id === slot.fact_ids[0]);
      return f ? `Info dari ${biz.name}: ${f.text}` : "";
    }
    case "slow_mover":
      if (!first) return "";
      return `Sudah kenal ${first.name}? Harga ${formatIdr(first.price_idr)} per ${first.unit}. Tanya langsung ke kami di ${biz.name}.`;
    case "offer_card": {
      const offer = inputs.approved_offers.find((o) => o.id === slot.offer_id);
      if (!offer || !first) return "";
      const word = capitalize(offer.wording_allowed[0] ?? "");
      const window = `Berlaku ${fmtDate(offer.valid_from)} sampai ${fmtDate(offer.valid_to)}.`;
      if (offer.kind === "percent" && offer.percent !== undefined) {
        return `${word} ${offer.percent}% untuk ${first.name}! Harga normal ${formatIdr(first.price_idr)}, jadi ${formatIdr(discountedPrice(first.price_idr, offer.percent))} per ${first.unit}. ${window}`;
      }
      if (offer.price_idr !== undefined) return `${word}: ${first.name} hanya ${formatIdr(offer.price_idr)} (harga normal ${formatIdr(first.price_idr)}). ${window}`;
      return "";
    }
    case "weekly_recap": {
      const parts = slot.skus.map((sku) => `${product(sku)?.name ?? sku} ${sold(sku)}`);
      return `Rekap pekan lalu di ${biz.name}: ${parts.join(", ")}. Terima kasih sudah memilih kami.`;
    }
  }
}

export const templateWriter: Writer = {
  id: "template-v0",
  model: null,
  provider: "local-code",
  estimateIdr: () => 0,
  async write(req) {
    return { text: renderTemplate(req.slot, req.inputs), usage: { input_tokens: 0, output_tokens: 0 } };
  },
};

export interface MakeResult {
  draft: Draft;
  usage: { calls: number; input_tokens: number; output_tokens: number; cost_idr: number };
  /** Set when the requested writer was not used, with the reason. */
  fallback?: string;
}

export interface MakeOptions {
  writer: Writer;
  gate: CostGate;
  attempt?: number;
  feedback?: Issue[];
}

export async function makeDraft(slot: Slot, inputs: MarketingInputs, opt: MakeOptions): Promise<MakeResult> {
  const attempt = opt.attempt ?? 1;
  const req: WriterRequest = { slot, inputs, feedback: opt.feedback ?? [], attempt };
  const usage = { calls: 0, input_tokens: 0, output_tokens: 0, cost_idr: 0 };
  const id = `draft-${hashOf({ business: inputs.business.id, slot: slot.id, attempt }).slice(0, 12)}`;
  const done = (text: string, writer: Writer, fallback?: string): MakeResult => ({
    draft: { id, slot_id: slot.id, text, writer: writer.id, attempt },
    usage,
    ...(fallback ? { fallback } : {}),
  });

  const fallbackToTemplate = async (reason: string): Promise<MakeResult> => {
    const r = await templateWriter.write(req);
    return done(r.text, templateWriter, reason);
  };

  if (opt.writer.model === null) {
    const r = await opt.writer.write(req);
    return done(r.text, opt.writer);
  }

  // A model call: the gate answers BEFORE anything is sent.
  const decision = opt.gate.authorize({ idr: opt.writer.estimateIdr(req), provider: opt.writer.provider, model: opt.writer.model });
  if (!decision.allowed) return fallbackToTemplate(`${decision.reason}: ${decision.detail}`);
  usage.cost_idr = opt.gate.records[opt.gate.records.length - 1]?.idr ?? 0;
  try {
    const r = await opt.writer.write(req);
    usage.calls = 1;
    usage.input_tokens = r.usage.input_tokens;
    usage.output_tokens = r.usage.output_tokens;
    return done(r.text, opt.writer);
  } catch (e) {
    return fallbackToTemplate(`WRITER_ERROR: ${e instanceof Error ? e.message : String(e)}`);
  }
}
