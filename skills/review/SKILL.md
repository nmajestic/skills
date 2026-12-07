---
name: review
description: Reviews a branch diff across 8 engineering lenses with 1–3 fresh-context reviewers and self-verification. Use after verify passes on a branch diff. Don't use for whole-codebase audits (use audit).
license: MIT
---

# review
Only judgment stage. Runs after `verify PASS`. Never modifies code. Standalone: read `references/conventions.md` first. Load `references/lenses.md` only inside reviewer prompts.

## Step 0: Prepare diff once
`bash <skill-dir>/scripts/prepare-diff.sh --run <NNNN> --round <n> [--from <last-reviewed-sha>]`
Omit `--from` on Round 1 (Full); pass `--from <last-reviewed-sha>` on Fix rounds.

## Consolidated fresh-context routing
Skip inapplicable lenses: `DOCS_ONLY=1` → `spec-auditor, maintainer, consumer` only; `HAS_TESTS=0` → skip `test-skeptic`; internal-only → skip `consumer`.
- **Round 1 (Full):**
  - `S` or `DIFF_LINES < 150` or `DOCS_ONLY=1`: **1** reviewer covering all applicable lenses.
  - `M` (`150..499` lines): **2** parallel reviewers (`[spec-auditor, bug-hunter, test-skeptic]` + `[attacker, reliability, performance, maintainer, consumer]`).
  - `L` (`≥500` lines): **3** parallel reviewers (`[spec-auditor, test-skeptic, consumer]` + `[bug-hunter, reliability]` + `[attacker, performance, maintainer]`).
- **Fix round (round > 1):** **1** reviewer on `--from <last-reviewed-sha>` diff confirming prior findings fixed + zero regressions (never raise new nits on unchanged code). Clean Fix round → `review PASS`.

## Steps
1. Run `prepare-diff.sh`.
2. Dispatch read-only `code-reviewer` (`pro`) subagent(s) in 1 message with `references/lenses.md`, assigned lenses, listed `spec.md`/`plan.md` sections, and `DIFF_FILE`. Each returns its compact table/AC check + receipt directly; caller writes `<git-common-dir>/astack/tmp/NNNN/review-r<n>.md` (or `-p<k>.md`).
3. If ≥2 parallel reviewers returned `FINDINGS`, dispatch 1 fresh-context `code-reviewer` (`pro`) verifier (`references/lenses.md` Verifier contract) on those `-p<k>.md` files; caller writes merged `review-r<n>.md`.
4. Route any `ATTENTION` items or `test-skeptic` frozen-test edits to `engineering-manager` (`EM APPROVE` → log approved test change / fix; `EM REJECT` → close as EM decision).
5. Append 1 row to `<git-common-dir>/astack/runs/NNNN.md` (`Review` round, SHA, verdict, counts) — no git commit.

## Receipt
`review PASS round <n>` · `review FINDINGS round <n>: <count> [nits-only]` · `review WAITING safeguard`
