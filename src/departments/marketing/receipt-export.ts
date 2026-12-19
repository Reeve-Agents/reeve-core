import { contractHash, type DepartmentContract } from "../contract";
import { RECEIPT_EXPORT_FORMAT, RECEIPT_EXPORT_VERSION } from "../receipt-verifier";
import { receiptHash, toPublicBody, verifyChain, type PublicReceipt, type Receipt } from "./receipts";

/*
 * Export of a Marketing receipt chain for someone outside Reeve. Hashes and outcomes only: the draft text,
 * the owner's rejection note and any error text stay behind, represented by their hashes. The file can be
 * checked offline with the verifier page or `npm run verify-receipts`.
 */

export interface ReceiptExport {
  format: typeof RECEIPT_EXPORT_FORMAT;
  version: typeof RECEIPT_EXPORT_VERSION;
  department: "marketing";
  contract_hash: string;
  receipt_count: number;
  head_hash: string;
  receipts: PublicReceipt[];
}

export function toPublicReceipt(r: Receipt): PublicReceipt {
  const { receipt_hash, ...body } = r;
  const pub = { ...toPublicBody(body), receipt_hash };
  if (receiptHash(body) !== receipt_hash) throw new Error("EXPORT_REFUSED: a receipt does not match its hash");
  return pub;
}

/** Builds the export. Refuses a chain that is already broken or that mixes contracts. */
export function exportMarketingReceipts(receipts: readonly Receipt[], contract: DepartmentContract): ReceiptExport {
  if (receipts.length === 0) throw new Error("EXPORT_REFUSED: there are no receipts to export");
  const verdict = verifyChain(receipts);
  if (!verdict.ok) throw new Error(`EXPORT_REFUSED: the chain is broken at receipt ${verdict.broken_at} (${verdict.reason})`);
  const cHash = contractHash(contract);
  if (receipts.some((r) => r.contract_hash !== cHash)) throw new Error("EXPORT_REFUSED: the receipts name more than one contract");
  return {
    format: RECEIPT_EXPORT_FORMAT,
    version: RECEIPT_EXPORT_VERSION,
    department: "marketing",
    contract_hash: cHash,
    receipt_count: receipts.length,
    head_hash: receipts[receipts.length - 1]!.receipt_hash,
    receipts: receipts.map(toPublicReceipt),
  };
}

export function serializeReceiptExport(e: ReceiptExport): string {
  return `${JSON.stringify(e, null, 2)}\n`;
}
