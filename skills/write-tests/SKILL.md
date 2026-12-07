---
name: write-tests
description: Writes minimal failing tests from spec.md acceptance criteria (firewalled from plan tasks) and commits them frozen. Use after plan approval. Don't use to run existing test suites (use verify).
license: MIT
---

# write-tests
Turn ACs into failing tests independent of the plan's implementation strategy. Standalone: read `references/conventions.md` first.

## Strict input firewall & rules
Pass test-writer subagents ONLY: `spec.md` (ACs + `test` edges) and from `plan.md` ONLY `Context` test conventions, `Interfaces`, `Coverage` test paths, `Commands` test cmd. **NEVER** pass `Approach`, `Tasks`, or `Waves`.
- **Budget:** `1` test/AC (`2` only for two distinct behaviors); edge cases only if tagged `test`. Over-budget requires **EM approval**.
- **Quality:** assert via public interfaces; name realistic bug caught; fake external boundaries only; deterministic; dedicated test files (overlap with impl `Files` → `BLOCKED plan-mismatch`).
- `fix`: failing repro regression test. `refactor|chore|docs`: 0 new tests, baseline pass.

## Steps
1. **Dispatch (fresh context):** **1** `test-writer` subagent (fallback `self`; split up to 3 only on `L` with >4 test files) to create bare stubs (`todo!()`/`NotImplementedError`/`throw`), write tests, run test command, and return `<file> DONE <n> tests`, per-test `<test> FAIL|PASS <reason>`, `existing PASS|FAIL <n>`.
2. **Validate red:** keep good red (assertion/stub failure); fix bad red (syntax/import); strengthen already-passing or `BLOCKED spec-gap`; fix stubs if existing tests broke.
3. **Commit & record:**
   - Commit tests + stubs: `test(<scope>): add failing tests for <slug> [NNNN]`. Capture short SHA (`git rev-parse --short HEAD`).
   - Update `<git-common-dir>/astack/runs/NNNN.md` with `FrozenCommit`, `FrozenFiles`, `Budget`, and compact `Tests` rows (`AC | Test | File | Bug`). (Stubs are NOT frozen.)

## Frozen test policy & receipt
Later edits to frozen test files require **EM approval** + logging in `runs/NNNN.md` (`ApprovedTestChanges`).
`write-tests DONE <n> tests <hash>` · `write-tests BLOCKED <reason>`
