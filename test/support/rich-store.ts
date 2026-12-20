import kosJson from "../../fixtures/marketing/kos-melati.json" with { type: "json" };
import mmJson from "../../fixtures/marketing/minimarket-berkah.json" with { type: "json" };
import { CostGate } from "../../src/departments/index";
import {
  LogPublisher, MarketingInputs, ReceiptStore, logPublishDefinition, marketingContract, renderTemplate, runMarketingLoop, templateWriter,
  type Publisher, type Writer,
} from "../../src/departments/marketing/index";

export const kosInputs = MarketingInputs.parse(kosJson);
export const mmInputs = MarketingInputs.parse(mmJson);

const newGate = (cap = 0) => new CostGate({ owner: "owner-demo", department: marketingContract.id, task: "weekly-plan", cap_per_run_idr: cap, max_calls_per_run: 12 });

const BAD = "Mi Instan Goreng diskon 40% hari ini, Rp3.500, menyembuhkan maag.";

/** A writer that returns a draft the content check must hold. No network. */
function badWriter(): Writer {
  let calls = 0;
  return {
    id: "mock-model",
    model: "claude-haiku-5-5",
    provider: "mock",
    estimateIdr: () => 10,
    async write(req) {
      calls += 1;
      return { text: calls <= 2 ? BAD : renderTemplate(req.slot, req.inputs), usage: { input_tokens: 100, output_tokens: 50 } };
    },
  };
}

/**
 * One shared receipt store holding every kind of outcome: logged, owner_rejected, held_check_failed,
 * uncertain, refused_tool_drift and refused_approval. One monotone clock, so receipts are in time order.
 */
export async function buildRichStore(): Promise<ReceiptStore> {
  const store = new ReceiptStore();
  let t = Date.parse("2026-12-20T09:00:00.000Z");
  const now = () => new Date((t += 10_000)).toISOString();
  const base = { contract: marketingContract, writer: templateWriter, gate: newGate(), ownerDecide: () => ({ decision: "approve" as const }), publisher: new LogPublisher(), store, controls: { paused: false }, now };

  await runMarketingLoop({ ...base, inputs: kosInputs, week_start: "2026-12-21" });
  await runMarketingLoop({
    ...base, inputs: mmInputs, week_start: "2026-12-28", publisher: new LogPublisher(),
    ownerDecide: (v) => (v.slot.kind === "fact" ? { decision: "reject", note: "wrong week, private owner note" } : { decision: "approve" }),
  });
  await runMarketingLoop({ ...base, inputs: mmInputs, week_start: "2027-01-04", writer: badWriter(), gate: newGate(1000) });
  const flaky: Publisher = { tool: "log.publish_draft", definition: () => logPublishDefinition, async publish() { throw new Error("disk full, secret detail"); } };
  await runMarketingLoop({ ...base, inputs: kosInputs, week_start: "2027-01-11", publisher: flaky });
  await runMarketingLoop({ ...base, inputs: kosInputs, week_start: "2027-01-18", liveTools: () => [] });
  await runMarketingLoop({ ...base, inputs: mmInputs, week_start: "2027-01-25", approvalTtlMs: 1, now: () => new Date((t += 10_000)).toISOString() });
  return store;
}
