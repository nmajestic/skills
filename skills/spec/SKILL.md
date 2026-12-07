---
name: spec
description: Turns an idea, bug report, or issue into an EM-approved Given/When/Then spec in .record/NNNN-slug/spec.md. Use to define requirements before planning. Don't use to design implementation (use plan).
license: MIT
---

# spec
Define **what** changes and **why**—never **how**. Standalone: read `references/conventions.md` first. Pipeline: skip if loaded.

## Steps
1. **Classify:** verify clean default branch; pick `type` (`feat|fix|refactor|chore|docs`), `scale` (`S|M|L`), kebab-case `<slug>`, next `NNNN`.
2. **Gather facts:** 0 explorers on `S`/`M`; max 1 read-only explorer (`research` / `flash`, `≤8` lines) only if repo is huge/unfamiliar. No design work.
3. **Draft spec:** write `<git-common-dir>/astack/drafts/NNNN-<slug>-spec.md` (`Status: draft`):
   - Meta: `Run | Type | Scale | Issue | Status: draft`
   - `## Problem` & `## Scope & Behavior` (exact repro + Expected/Actual if `fix`)
   - `## Non-goals` (≥1 plausible exclusion) & `## Constraints`
   - `## Acceptance criteria`: `AC-1:` concrete Given/When/Then observable results (0 vague words, 0 impl details; `fix` = repro regression AC; `refactor/chore/docs` = preserved behavior)
   - `## Edge cases`: table `# | Case | Expected | test|no test` (`test` only where real bug hides)
   - `## Split`: split into ordered PR parts if >10 ACs or unrelated features (keep part 1 here)
   - `## Open questions`: genuine behavioral ambiguities + recommended defaults (empty if clear)
4. **EM Approval Gate:** spawn fresh-context `engineering-manager` (`pro`) subagent with ONLY draft path + `Open questions`. Revise on `EM REJECT` (max 3 rounds). Stop for user only on `EM ESCALATE`.
5. **Commit on `EM APPROVE`:** apply EM answers, clear `Open questions`, set `Status: approved (EM)`. Create `<type>/<slug>` from latest default branch, move to `.record/NNNN-<slug>/spec.md`, commit `chore(record): approve spec [NNNN]`.

## Done & receipt
Standalone stops after approval commit.
`spec DONE <type>/<slug> scale=<S|M|L>` · `spec BLOCKED <reason>`
