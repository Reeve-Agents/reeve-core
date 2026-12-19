# Independent receipt verifier v0

Status: **draft**. Tested on synthetic data only. No network, no account, no chain call.
Like `department-contract.md`, this note sits here because the code sits here. When Hans approves, it moves to the hub.

## What it is for

The Hult pilot counts "receipts checked by someone other than the operator". A third party (an accountant, a cooperative officer, a judge) must be able to check an exported receipt file **without Reeve, without an account and without network**. This is that check.

```
Marketing receipt chain --exportMarketingReceipts--> export file (JSON, hashes and outcomes only)
                                                          |
              +-------------------------------------------+------------------------------+
              v                                           v                              v
   verifier/receipt-verifier.html            node scripts/verify-receipts.mjs      verifyReceiptExport()
   (drop the file, any browser, file://)     (exit 0 = no break, 1 = break)         (library, same code)
```

## Files

| File | What |
|---|---|
| `src/departments/receipt-verifier.ts` | The checker. Pure, no imports, no network. SHA-256 is written out in the file so the same code runs in a browser. |
| `src/departments/marketing/receipt-export.ts` | `exportMarketingReceipts`, `serializeReceiptExport`. Refuses an empty, broken or foreign-contract chain. |
| `src/departments/marketing/receipts.ts` | `toPublicBody`: the public form of a receipt. |
| `src/departments/receipt-verifier-page.ts` | Builds the HTML page from the checker source (types stripped). Nothing is copied by hand. |
| `verifier/receipt-verifier.html` | The built page, committed. A test fails if it drifts from the source. Rebuild with `npm run build:verifier`. |
| `scripts/verify-receipts.mjs` | The command line check (`npm run verify:receipts -- <file>`). Needs Node 22.18 or newer. |
| `src/departments/receipt-audit.ts` | 56 planted defects (see below). |

## The export format (version 1)

```
{ "format": "reeve-receipt-export", "version": 1, "department": "marketing",
  "contract_hash": "<sha256>", "receipt_count": N, "head_hash": "<sha256>", "receipts": [ ... ] }
```

- Each receipt keeps its hash, `prev_hash`, `seq`, keys, outcome, check result, approval and binding, cost numbers and time.
- **Free text is replaced by its hash.** The owner's rejection note and tool or model error messages can hold business details, so `action.detail` becomes `action.detail_hash` and `usage.fallback` becomes `usage.fallback_hash`. The receipt hash is computed over this public form, so the stored receipts and the export share one chain.
- The verifier refuses a file that still contains those free-text fields (`FREE_TEXT_PRESENT`).
- `business_id` is an opaque slug, not a name. It is the one identifier left in the file.
- Not in the file: the draft text, prices, names, the contract content, tool arguments.

## What the verifier checks, in order

1. Size, JSON, format id, version, department, header keys, hash formats, receipt count, at least one receipt.
2. For each receipt: exact shape (no missing and no extra fields), `seq` is 1, 2, 3 ..., `prev_hash` is the hash of the receipt before (genesis for the first), the receipt hash matches its content, the contract hash matches the header, time never goes backwards, the outcome is known, a failed content check never leads to an action, the approval rules below, and a closed action key is not closed twice.
3. Approval rules: a draft held by the check has no approval. A rejection has a `reject` decision and no binding. Every approved write has an `approve` decision, the same artifact and contract hash as the receipt, and an action binding whose tool, idempotency key and contract hash match the receipt, with an expiry after its issue time and at most 24 hours later.
4. After the last receipt: the count and the head hash match the header. Optional: the head hash and contract hash match values you got elsewhere (`expect_head`, `expect_contract_hash`).

It returns `ok` with a summary, or the **first** break: a reason code, the receipt number (1-based, or none for a whole-file problem), the field, and a plain message in English and Indonesian. 29 reason codes are listed in `VERIFY_MESSAGES`.

## Planted defects

`plantedReceiptDefects` has 56 cases. Each is applied to a real mixed export (27 receipts, all six outcomes) and must be refused **with its own code and receipt number**. A case caught for another reason counts as a survivor.

- Edits: outcome, amount, argument hash, artifact hash, contract hash in one receipt, check flag, free text added, field added, field missing, wrong type, short or capital-letter hash.
- Structure: receipt removed (middle, first, last), reordered, duplicated, forged receipt inserted (wrong prev; right prev but later numbers not shifted), edited receipt with only its own hash recomputed (middle, last).
- Header and file: head hash swapped, count raised, contract hash swapped, version bumped, format id changed, unknown department, extra header field, empty receipt list, truncated file, empty file, non-JSON, a JSON list.
- Approval, with every hash recomputed so only the meaning rules can catch it: binding stripped, approval removed, method upgraded to a passkey, rejection flipped to approval, approval on a held draft, failed check relabeled as logged, tool or key or artifact swapped in the binding, window too long or inverted, sequence gap, time going backwards, unknown outcome, a closed key replayed.
- Complete rewrites (only with an outside value): tail cut off and header rewritten, forged receipt appended, contract swapped everywhere, wrong expected contract.

Tests (`test/receipt-verifier.test.ts`): zero survivors, zero skipped. Switching off any one check the planted cases depend on produces survivors, and switching them all off lets most defects through. The three always-on codes (not JSON, too large, bad shape) cannot be switched off.

## What an off-machine verifier can and cannot prove

**It proves**
- The file is internally consistent: no receipt was edited, removed, added or reordered after the export, and no approved write lost its action binding.
- Every approved write names the tool, key and contract it was approved for, and the approval window was valid.

**It does not prove**
- That the business facts are true. A receipt says what the system recorded, not that the sale or the post happened. The owner can still approve something false.
- That a real person approved. The approval method is `demo-stub-no-passkey` in v0, and the verifier requires exactly that. A real passkey check is a later change.
- That the file is complete or the latest. **A prefix of a valid chain is also valid**, and someone who holds this code can re-forge a whole chain and its header. Only a head hash obtained somewhere else (the pilot plan, a message sent at export time, or an optional Monad anchor in `reeve-api`) catches that. Use `--expect-head` or the head box on the page. Without it the page says so.
- That the arguments of a write match the approval. `action_hash` cannot be recomputed because the arguments are not in the file. The verifier checks that the binding fields are present and consistent, not the hash over them.
- That the contract is the right one. The contract content is not exported, so its hash is opaque. Compare it with a value you were given (`--expect-contract`).

Monad anchoring is a separate optional step in `reeve-api`. This code does not call any chain.

## Real and stub

| Part | State |
|---|---|
| Export, verifier, HTML page, CLI, planted-defect audit | real code, tested on synthetic data |
| Page checked in a real browser | once by hand: headless Chrome on a `file://` copy, clean file and tampered file, English and Indonesian. Not automated. |
| Approval method | stub (`demo-stub-no-passkey`) |
| Head hash published outside the file | not built, `[AWAITING DECISION: who publishes it, where]` |
| Monad anchor | not built here, optional in `reeve-api` |
| Other departments' receipt shapes | not supported: `UNSUPPORTED_DEPARTMENT` |

## Open questions

- `[AWAITING DECISION: where the expected head hash is published]` (a signed message at export time, the pilot sheet, or the optional anchor).
- A file that spans a contract change holds receipts under two contract hashes. v0 refuses it (`CONTRACT_MISMATCH`); an export per contract epoch is the simple answer.
- A second department needs its own export shape. The envelope has a `department` field for that.
- Optional disclosure of a free-text field to one verifier (reveal the text, the verifier checks it against the hash) is not built.
- JavaScript number formatting is part of the canonical form. A verifier in another language must reproduce it for the cost numbers (all integers in v0).
- Automated real-browser test of the page (Playwright is not a dependency here).
