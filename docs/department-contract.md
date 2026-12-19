# Department contract and Marketing and Content v0

Status: **draft**. Tested on synthetic data only. Nothing is posted, sent or paid.
This note sits here because the code sits here. When Hans approves, it moves to the hub (`reeve-api/docs`) and this file becomes a pointer.

## Why reeve-core

The contract is shared domain schema, like the packs and the rulebook, so it lives next to them.
`reeve-core` already has zod, vitest and strict TypeScript, and no network or database code.
`reeve-api` stays the place that will later run a department (Operator, broker, Auditor). It can import the contract from `@reeve/core/departments`.

## What a department contract says

Source: `src/departments/contract.ts`. Each field maps to a "Kontrak Departemen" section in the vault.

| Field | Meaning |
|---|---|
| `goal`, `inputs`, `forbidden_inputs`, `outputs` | Tujuan, Input, Output |
| `agents` | Who makes, checks, runs and approves. Flags, not names |
| `connectors[].tools[]` | Konektor and Izin: each tool has `mode` (read, write, irreversible), `effect`, `scopes`, `approval`, `enabled`, `idempotency_key` |
| `permissions` | Autonomy (`draft_only`, `approved_only`, `earned`), denied actions, egress hosts, the pause-all switch |
| `model_limits` | Tingkat model: allowed models, calls and tokens per run |
| `cost_gate` | Anggaran: caps in IDR, refuse **before** the call, refuse an unknown price |
| `approval_gate` | Gerbang persetujuan: what needs the owner, bound to the artifact hash and the contract hash |
| `idempotency` | Idempotensi: key parts, and an uncertain outcome is reported and stopped, never retried |
| `evidence`, `fallback`, `kpis`, `status` | Bukti, Fallback, KPI, Status (`draft`, `active`, `stopped`) |

`validateDepartmentContract` returns issues with a code. Examples: a read tool with write power, an enabled external tool under `draft_only`, an irreversible tool without a passkey, the maker also checking, a model as the checker, no pause switch, an approval not bound to the artifact, an email or token in the contract, an `[AWAITING ...]` scope on an enabled tool. `test/department-contract.test.ts` plants each one.

The cost gate (`src/departments/cost-gate.ts`) records every allowed call with owner, department, task and provider, and refuses on unknown price, cap, call limit or pause.

## Marketing and Content loop

Source: `src/departments/marketing/`.

```
plan (weekly calendar from sales)  ->  make (post drafts)  ->  check (claim-safe rules)
   -> one retry with the issues  ->  owner approval (hash-bound)  ->  log-only publish  ->  receipt
```

- **Plan** (`plan.ts`): five slots from the last full sales week: bestseller, fact, slow mover, approved offer, weekly recap. Every number a post may use is listed in the slot with its source. Missing data leaves the slot out and writes `[AWAITING DATA: ...]`.
- **Make** (`make.ts`): a template writer (plain code, Rp0) is the default. A model writer is optional and must pass the cost gate first. Refusal or error falls back to the template and the reason goes into the receipt.
- **Check** (`check.ts`): deterministic code, never a model. Rules: invented discount or "free", price not in inputs, percent or number not traced, offer not valid on the date, health claim, certification or superlative without owner-approved fact, unapproved link, phone or email, instruction leak, length, empty text, leftover placeholder.
- **Planted-defect audit** (`planted.ts`): breaks a passing text in 18 known ways. A defect the checker misses is a survivor. The tests weaken the checker on purpose to prove survivors show up.
- **Approval** (`loop.ts`): a draft that failed the check cannot be approved. The approval is bound to the artifact hash and the contract hash, so an edit afterwards voids it.
- **Publish**: `log.publish_draft` writes a log line. The receipt says `logged_not_published`.
- **Receipts** (`receipts.ts`): hash-chained, one per outcome, with the idempotency key. A second run of the same week adds nothing.

## Real and stub

| Part | State |
|---|---|
| Contract schema and validator, cost gate, plan, check, planted-defect audit, approval binding, receipt chain, pause switch | real code, tested on synthetic data |
| Log publisher | stub, writes to memory only |
| Owner approval method | stub: `demo-stub-no-passkey` |
| Model Worker | optional, mocked in tests; the Rp0 cap means a real model is never called |
| Instagram connector | not built, `enabled: false`, scope is `[AWAITING DATA: ...]` |
| Meko artifact write, ledger number, `trace_hash` | not wired in v0 |
| Prices of model calls | the Worker supplies an estimate; real provider prices are `[AWAITING DATA]` |

## Open questions

- `[AWAITING DECISION: cost cap per run and per period]` (Hans). At Rp0 a model is always refused.
- `[AWAITING DECISION: how a contract is approved, and by whom]`.
- `[AWAITING DATA: exact Meta or Composio Instagram publish scope]`, not verified.
- The Indonesian health and claim word lists in `check.ts` need a legal review.
- The hub module card `reeve-api/docs/03-modules/repo-core.md` should list `@reeve/core/departments`. Not changed here.
- Whether the Operator and broker in `reeve-api` should import this contract.
