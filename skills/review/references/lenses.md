# Review lenses & self-verification

## Lenses
- **spec-auditor:** every AC + `test` edge genuinely met in code; interfaces match `plan.md`; zero untraced scope/non-goals. (Full round: emit `| AC | Met? | file:line, test |`.)
- **bug-hunter:** wrong operators/conditions, off-by-one, empty/null/zero/negative/boundary/unicode bugs, invalid state order.
- **attacker:** untrusted input → injection/traversal/template/deser, authn/authz bypass, secrets/PII leaks, `unsafe`/overflow, risky deps.
- **performance:** worse algorithmic complexity, nested loops/N+1 on growing data, blocking I/O on hot/async paths, unbounded caches (realistic scale only).
- **reliability:** swallowed errors, recoverable panics, partial writes/no rollback, leaked handles/locks, races/deadlocks, missing/unbounded retries & timeouts.
- **maintainer:** unclear names, god functions, deep nesting, duplicated repo helpers, dead code, speculative complexity, convention violations, "what"-only comments.
- **test-skeptic:** read `spec.md` + `plan.md` (`Interfaces`) + test hunks ONLY; flag weak/tautological/internal-coupled/non-deterministic/over-budget tests; propose exact fix (EM approval needed).
- **consumer:** confusing params/defaults/errors (missing what+action), breaking public API/CLI/config changes, missing/stale docs/help text.

## Reviewer rules (built-in self-verification)
- Read ONLY assigned lenses' inputs (`spec.md`, `plan.md` `Interfaces`/`Decisions`/`Risks`, `DIFF_FILE`, plus cited code lines). NEVER read `implementation.md` or other reviewers' files.
- Open every cited `file:line` and actively try to **disprove** your finding before reporting. Drop anything unreachable, already handled, style/lint-covered, or speculative.
- Never challenge EM-approved spec/plan decisions as findings—raise as `ATTENTION` with options only.
- `blocking` = unmet AC, wrong behavior, security flaw, or data loss AND MUST include a concrete `Fails when` input/state.
- Fix rounds: verify prior findings are fixed without regressions; NEVER raise new `nit`s on unchanged code.

## Output format (return compact output + receipt directly; caller writes file)
If 0 findings: return `CLEAR` (plus `AC check` table for `spec-auditor`). Else return:
`| ID | Severity (blocking|should-fix|nit) | file:line | Problem | Fails when | Fix |`
Plus optional `| ATTENTION | Question | Options |` (only if questioning an EM-approved decision).
Final line: `<reviewer> CLEAR` or `<reviewer> FINDINGS <n> ATTENTION <m> [nits-only]`.

## Verifier contract (only when ≥2 parallel reviewers returned findings)
Read ONLY reviewer draft files, `spec.md`, `plan.md` (`Decisions`/`Interfaces`), and cited `file:line`. Deduplicate overlapping findings (`From`), disprove false positives against real code, resolve lens conflicts via `spec.md`/`plan.md` (unresolved → `ATTENTION`), return final Findings table + `| Dropped | Why disproved |` + final line `verifier CLEAR` or `verifier FINDINGS <n> ATTENTION <m> [nits-only]`.
