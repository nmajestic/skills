# Working on the Astack repo

- Skills live in `skills/<name>/SKILL.md`. The folder name and the `name` in
  the frontmatter must match and be lowercase kebab-case.
- Skill frontmatter uses only `name`, `description` and `license`, so the same
  files load in Antigravity, Gemini CLI, Claude Code and OpenCode. Keep every
  `SKILL.md` body under 24,000 bytes.
- Custom Antigravity subagents live in `agents/<name>.md` and must use only
  documented built-in tool names.
- `shared/conventions.md` is the source of truth for rules every skill shares.
  Never edit `skills/*/references/conventions.md` directly. Edit the shared
  file, then run `scripts/sync-shared.sh`.
- Run `scripts/check.sh` before committing. CI runs the same script.
- Keep the plugin version in `.antigravity-plugin/plugin.json`,
  `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` identical.
