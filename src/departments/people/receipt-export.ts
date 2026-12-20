import { contractHash, type DepartmentContract } from '../contract';
import { RECEIPT_EXPORT_FORMAT, RECEIPT_EXPORT_VERSION } from '../receipt-verifier';
import { verifyChain, type Receipt } from '../marketing/receipts';
import { toPublicReceipt } from '../marketing/receipt-export';

/** Exports a single-contract chain in the existing public receipt format. */
export function exportPeopleReceipts(receipts: readonly Receipt[], contract: DepartmentContract) {
  if (!receipts.length) throw new Error('EXPORT_REFUSED: no receipts');
  const verdict = verifyChain(receipts);
  if (!verdict.ok) throw new Error(`EXPORT_REFUSED: broken chain at ${verdict.broken_at}`);
  const hash = contractHash(contract);
  if (receipts.some(receipt => receipt.contract_hash !== hash)) throw new Error('EXPORT_REFUSED: contract mismatch');
  return { format: RECEIPT_EXPORT_FORMAT, version: RECEIPT_EXPORT_VERSION, department: 'people', contract_hash: hash, receipt_count: receipts.length, head_hash: receipts[receipts.length - 1]!.receipt_hash, receipts: receipts.map(toPublicReceipt) };
}
