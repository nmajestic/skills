---
name: plan
description: Produces an EM-approved implementation plan in .record/NNNN-slug/plan.md with repo-scan, design forks, interfaces, waves, and verified commands. Use after spec approval. Don't use before an approved spec exists (use spec).
license: MIT
---

# plan
Produce an exact plan so `implement` never guesses. Standalone: read `references/conventions.md` first. Revision mode (`plan-mismatch|needs-file`): read `references/revision-mode.md` instead.

## Steps
1. **Input:** require approved `.record/NNNN-<slug>/spec.md`.
2. **Scan & explore:** run `bash <skill-dir>/scripts/repo-scan.sh` (if `graph_query` or `/graph` is available, run `hubs` / `impact` to check blast radius and coupling).
   - `S` / small `M`: **0** subagent explorers (do targeted reads inline only if needed).
   - Large `M`: max **1** `research` (`flash`) explorer; `L`: max **2** `research` (`flash`) explorers (`≤10` lines: `FILES/CONTRACTS/REUSE/LANDMINES/COMMANDS`).
3. **Verify tools upfront:** confirm every CI/manifest check command and tool exists; missing required tool → `plan BLOCKED missing-tool:<name>` now. Note pre-existing `audit` advisories.
4. **Draft `.record/NNNN-<slug>/plan.md` (`Status: draft`):**
   - `## Context` (Key files, Conventions, Reuse, Landmines)
   - `## Commands` (`test | lint (warn=err) | format (check) | type-check | build | audit | ci`; `N/A: <reason>` only if inapplicable)
   - `## Approach` + `### Decisions` fork table (`Fork | Options & trade-offs | Recommended | Decision`) for every real architecture/contract/dep fork (never ask trivial naming)
   - `## Interfaces` (exact new/changed signatures, types, schemas, routes, errors)
   - `## Tasks` + `## Waves`: `T1`, `T2`… (setup first; Commit `[Tn]`, Files `CREATE`/`MODIFY` disjoint per wave, Depends on, Serves ACs/edges, exact Change, Done check; 1 task ideal for small fixes; max 4/wave, 8 only on `L`)
   - `## Coverage`: map every AC + `test` edge → tasks → **dedicated test file** (never inside impl-owned files)
   - `## Risks` (breaking changes, migrations, new deps) + `## Changelog` (`r1`).
5. **Self-check:** full AC/`test`-edge coverage, disjoint wave files, verified commands, new deps in `Risks`, zero open worker decisions.
6. **EM Approval Gate:** spawn fresh-context `engineering-manager` (`pro`) subagent with ONLY `spec.md` + `plan.md` paths + fork picks. Apply picks / revise on `EM REJECT` (max 3 rounds; `EM ESCALATE` → stop for user).
7. **Commit on `EM APPROVE`:** set `Status: approved (EM)`, commit `chore(record): approve plan [NNNN]`.

## Rules & receipt
Never alter spec (`plan BLOCKED spec-gap`). Standalone stops after commit.
`plan DONE <N> tasks <W> waves scale=<S|M|L>` · `plan BLOCKED <reason>`
