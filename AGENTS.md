# Working on the Astack repo

- Astack is exclusively a Google Antigravity plugin anchored at root `plugin.json` (`version: 0.4.0`).
- Skills live in `skills/<name>/SKILL.md` (11 skills). Folder name and `name` in frontmatter must match and be lowercase kebab-case. Keep every `SKILL.md` body under 24,000 bytes and frontmatter limited to `name`, `description`, and `license`.
- Custom Antigravity subagents live in `agents/<name>.md` and must use only documented built-in tool names.
- Scoped plugin rules live in `rules/astack-*.md` with valid `trigger` frontmatter (`always_on`, `glob`, `model_decision`, `manual`).
- Deterministic lifecycle hooks live in `hooks.json` -> `scripts/astack-hooks.mjs`; zero-dependency MCP server + interactive Board UI live in `mcp_config.json` -> `scripts/astack-mcp.mjs` + `assets/board.html`.
- `shared/conventions.md` is the source of truth for rules every skill shares. Never edit `skills/*/references/conventions.md` directly. Edit the shared file, then run `scripts/sync-shared.sh`.
- Run `scripts/check.sh` before committing (validates manifests, skills, agents, rules, hooks, MCP config, syntax, and runs `scripts/test-plugin.mjs`). CI runs the same script.
