# reeve-core docs

All Reeve documentation lives in one hub, in the reeve-api repo. This folder only points there, so nothing is written twice.

- Hub: [reeve-api/docs](https://github.com/Reeve-Agents/reeve-api/blob/main/docs/README.md)
- This repo's card: [repo-core.md](https://github.com/Reeve-Agents/reeve-api/blob/main/docs/03-modules/repo-core.md)
- Business rules: [business-rules.md](https://github.com/Reeve-Agents/reeve-api/blob/main/docs/01-business/business-rules.md)
- Tracker and decision queue: [tracker.md](https://github.com/Reeve-Agents/reeve-api/blob/main/docs/status/tracker.md)
- Exception, for now: [department-contract.md](department-contract.md) (draft, moves to the hub after approval), and [receipt-verifier.md](receipt-verifier.md) (draft, same).

The rules for working in this repo are in [CLAUDE.md](../CLAUDE.md) (same file in every Reeve repo; AGENTS.md is a copy).
When a change here alters behaviour, update this repo's card in the hub in the same change.

- Draft: [People and Staff department](people-department.md).

Tests named after a business rule: a test or group of tests that proves a department rule (BR-022 to BR-030 in the hub) starts its title with the rule ID, for example `describe("BR-023: cost gate", ...)`. The hub check lists these files for each rule; it cannot read this repo, so keep the IDs in sync by hand.
