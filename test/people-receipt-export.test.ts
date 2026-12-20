import { describe, expect, it } from 'vitest';
import { contractHash } from '../src/departments/contract';
import { hashOf } from '../src/departments/hash';
import { ReceiptStore } from '../src/departments/marketing/receipts';
import { verifyReceiptExport } from '../src/departments/receipt-verifier';
import { peopleContract } from '../src/departments/people/contract';
import { exportPeopleReceipts } from '../src/departments/people/receipt-export';

describe('BR-029, BR-030: people receipt export groundwork', () => {
  it('verifies a synthetic people receipt and catches a later edit', () => {
    const store = new ReceiptStore();
    const hash = hashOf('fixture');
    store.append({ idempotency_key: hash, business_id: 'demo', week_start: 'week', slot_id: 'slot', input_hash: hash, contract_hash: contractHash(peopleContract), artifact_hash: hash, writer: 'code', check: { passed: false, rules_run: 1, issue_rules: ['fixture'] }, approval: null, action: { tool: 'people.publish_schedule', status: 'held_check_failed', detail: 'held' }, usage: { calls: 0, input_tokens: 0, output_tokens: 0, cost_idr: 0, fallback: null }, at: '2026-12-19T00:00:00Z' });
    const doc = exportPeopleReceipts(store.receipts, peopleContract);
    expect(verifyReceiptExport(JSON.stringify(doc)).ok).toBe(true);
    doc.receipts[0]!.usage.cost_idr = 1;
    expect(verifyReceiptExport(JSON.stringify(doc))).toMatchObject({ ok: false, code: 'CONTENT_HASH' });
  });
});
