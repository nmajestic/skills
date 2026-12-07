# Plan revision mode

Use on `implement BLOCKED plan-mismatch|needs-file:<path>` or EM-requested plan revision.

1. Read ONLY the blocked/EM receipt, named files, and `.record/NNNN-<slug>/plan.md`.
2. Spec defect → return `plan BLOCKED spec-gap: <why>`.
3. Update `plan.md`: bump `Revision` (`rN`), add `Changelog` line, fix `Interfaces`/`Tasks`/`Waves`, mark invalidated committed tasks `REDO`. Run `plan` self-check.
4. **EM Gate:** spawn fresh-context EM with `plan.md` revision diff + reason (`EM APPROVE`, max 3 rounds; `EM ESCALATE` → stop for user).
5. Commit `chore(record): revise plan rN [NNNN]`, return `plan DONE rN revised <k> redo`.
