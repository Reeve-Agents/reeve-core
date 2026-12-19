// Checks an exported receipt file. No network, no account, no Reeve server.
// Usage: node scripts/verify-receipts.mjs <file> [--expect-head <hash>] [--expect-contract <hash>] [--json] [--id]
// Exit code 0 = no break found, 1 = a break was found, 2 = bad usage or unreadable file.
// Needs Node 22.18 or newer (runs TypeScript files directly).
import { readFileSync } from "node:fs";
import { verifyReceiptExport } from "../src/departments/receipt-verifier.ts";

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, v === undefined ? 1 : 2); return v ?? ""; };
const has = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const expectHead = flag("--expect-head");
const expectContract = flag("--expect-contract");
const asJson = has("--json");
const indonesian = has("--id");
const file = args[0];
if (!file || args.length !== 1 || expectHead === "" || expectContract === "") {
  console.error("usage: node scripts/verify-receipts.mjs <file> [--expect-head <hash>] [--expect-contract <hash>] [--json] [--id]");
  process.exit(2);
}
let text;
try { text = readFileSync(file, "utf8"); } catch (e) { console.error(`cannot read ${file}: ${e.code ?? "error"}`); process.exit(2); }

const verdict = verifyReceiptExport(text, { expect_head: expectHead, expect_contract_hash: expectContract });
if (asJson) console.log(JSON.stringify(verdict));
else if (verdict.ok) console.log(indonesian ? verdict.id : verdict.en, `\nhead ${verdict.head_hash}\ncontract ${verdict.contract_hash}`);
else console.error(`BROKEN [${verdict.code}] ${indonesian ? verdict.id : verdict.en}`);
process.exit(verdict.ok ? 0 : 1);
