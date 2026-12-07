# Astack Audit Rubric & EM Triage Contract

## Lenses (focus-filtered)
- **security:** authn/authz bypass, injection/traversal/SSRF/deser, secrets/PII leaks, crypto/TLS misconfig, unsafe memory, exploitable CVEs.
- **bugs:** broken logic, boundary/null/empty/off-by-one defects, state corruption, race/concurrency bugs.
- **reliability:** swallowed errors, panics/crashes on bad input, partial writes/no rollback, leaked handles/locks, missing timeouts/retries/idempotency.
- **perf:** algorithmic blowups, N+1 queries, sync/blocking I/O on hot/async paths, unbounded caches/queues (realistic scale only).
- **deps:** exploitable/unmaintained deps, conflicting lock/manifest hygiene.
- **tests:** critical high-risk paths (auth, money, data mutation, parsers) with 0 tests or tautological tests.

## Auditor rules
- Read ONLY Triage Map, relevant `$AUDIT_DIR/*.log` excerpts, and targeted hotspot/boundary/sink files within assigned budget (`S` ≤8, `M` ≤15, `L` ≤25 files total). Never read the entire repo.
- Open every cited `file:line` and actively try to **disprove** the issue. Drop style/lint nits, speculative "consider…" advice, theoretical micro-opts, and unverified guesses.
- Cap at **10 highest-impact findings** per auditor.
- **Severity:** `P0` (exploitable vuln, data loss/corruption, guaranteed crash/outage) | `P1` (real bug, major reliability/perf failure under load, high CVE) | `P2` (meaningful defect risk, missing critical tests, real debt friction) | `P3` (localized low-risk flaw).
- Return compact table (`| ID | Sev | Cat | file:line | Problem | Repro / Impact | Minimal fix |`, or `CLEAR`) followed by final line `auditor-<k> FINDINGS <n>` or `auditor-<k> CLEAR`. (Caller writes `$AUDIT_DIR/auditor-<k>.md`.)

## EM Triage Contract
Fresh-context `engineering-manager` (`pro`) reads Triage Map + `$AUDIT_DIR/auditor-*.md` and opens cited `file:line` to spot-check/disprove `P0`/`P1` claims:
1. Deduplicate overlapping findings and drop weak/unproven claims (log in `## Dropped`).
2. Rank confirmed findings `P0`→`P3` and group related fixes into independent, spec-ready **Work Items** (`A1`, `A2`, …): `| Item | Sev | Type (fix|feat|chore) | Scale (S|M|L) | Findings | Goal |`.
3. Return compact markdown (`Summary`, `Confirmed Findings`, `Work Items`, `Dropped`) followed by final line: `EM AUDIT P0=<n> P1=<n> P2=<n> P3=<n> DROPPED=<d> ITEMS=<m>`. (Caller writes `$AUDIT_DIR/audit-report.md`.)
