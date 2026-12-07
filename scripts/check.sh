#!/usr/bin/env bash
# Validate the Astack Antigravity plugin repo. Run before committing; CI runs it too.
set -uo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
fail=0
err() { echo "FAIL $*"; fail=1; }

# 1. Exclusively an Antigravity plugin: legacy multi-provider manifests must not exist.
[ ! -e "$root/.claude-plugin" ] || err ".claude-plugin must not exist"
[ ! -e "$root/.antigravity-plugin" ] || err ".antigravity-plugin must not exist (use root plugin.json)"
[ ! -e "$root/CLAUDE.md" ] || err "CLAUDE.md must not exist"

# 2. Canonical root plugin.json is valid and conforms strictly to schema.
manifest="$root/plugin.json"
[ -f "$manifest" ] || err "missing root plugin.json"
if [ -f "$manifest" ]; then
  python3 -m json.tool "$manifest" > /dev/null || err "plugin.json is not valid JSON"
  m_err=$(python3 -c "
import json, os, re
d = json.load(open('$manifest'))
allowed = {'\$schema','name','displayName','version','description','logo','suggestedPrompts','skills','disabled','author','homepage','repository','license','keywords','extensions'}
errs = []
extra = set(d.keys()) - allowed
if extra: errs.append('unexpected keys: ' + ','.join(sorted(extra)))
if not re.match(r'^[a-z0-9]+(-[a-z0-9]+)*$', str(d.get('name',''))): errs.append('invalid name')
if d.get('version') != '0.4.0': errs.append(f\"version '{d.get('version')}' != '0.4.0'\")
sp = d.get('suggestedPrompts')
if not isinstance(sp, list) or len(sp) > 3: errs.append('suggestedPrompts must be <= 3 items')
logo = d.get('logo')
if not logo or not os.path.isfile(os.path.join('$root', logo)): errs.append(f'missing logo: {logo}')
print('; '.join(errs))
" 2>/dev/null || echo "validation error")
  [ -z "$m_err" ] || err "plugin.json: $m_err"
fi

# 3. Every skill has valid frontmatter, matching folder name, and body <= 24,000 bytes.
for dir in "$root"/skills/*/; do
  name=$(basename "$dir")
  file="$dir/SKILL.md"
  [ -f "$file" ] || { err "$name: missing SKILL.md"; continue; }
  [[ "$name" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || err "$name: folder name is not lowercase kebab-case"
  [ "$(head -n1 "$file")" = "---" ] || err "$name: SKILL.md must start with frontmatter"
  fm=$(awk 'NR==1{next} /^---$/{exit} {print}' "$file")
  fm_name=$(printf '%s\n' "$fm" | sed -n 's/^name: *//p')
  [ "$fm_name" = "$name" ] || err "$name: frontmatter name '$fm_name' does not match folder"
  desc=$(printf '%s\n' "$fm" | sed -n 's/^description: *//p')
  [ -n "$desc" ] || err "$name: missing description"
  [ "${#desc}" -le 1024 ] || err "$name: description longer than 1024 characters"
  extra=$(printf '%s\n' "$fm" | grep -vE '^(name|description|license):' | grep -vE '^\s*$' || true)
  [ -z "$extra" ] || err "$name: frontmatter keys other than name, description, license"
  body_bytes=$(awk 'BEGIN{sep=0} /^---$/{sep++; next} sep>=2{print}' "$file" | wc -c | tr -d ' ')
  [ "$body_bytes" -le 24000 ] || err "$name: SKILL.md body ($body_bytes bytes) exceeds 24000 byte ceiling"

  # Shared conventions copy is in sync.
  cmp -s "$root/shared/conventions.md" "$dir/references/conventions.md" \
    || err "$name: references/conventions.md is out of sync (run scripts/sync-shared.sh)"

  # Every file a skill points to exists and scripts are executable.
  for ref in $(grep -oE '(templates|references)/[a-z0-9_.-]+\.md' "$file" | sort -u); do
    [ -f "$dir/$ref" ] || err "$name: SKILL.md mentions $ref, which does not exist"
  done
  for ref in $(grep -oE 'scripts/[a-z0-9_.-]+\.(sh|mjs)' "$file" | sort -u); do
    [ -f "$dir/$ref" ] || err "$name: SKILL.md mentions $ref, which does not exist"
    [ -x "$dir/$ref" ] || err "$name: $ref is not executable"
  done
done

# 4. Exact expected skill roster (11 skills).
expected="audit doctor graph implement land plan review run spec verify write-tests"
actual=$(ls "$root/skills" | sort | tr '\n' ' ' | sed 's/ $//')
[ "$actual" = "$expected" ] || err "skills folder has '$actual', expected '$expected'"

# 5. Native Antigravity subagents (5 required) & documented tool names only.
for req_agent in astack-lead code-reviewer engineering-manager test-writer worker; do
  [ -f "$root/agents/$req_agent.md" ] || err "missing agents/$req_agent.md"
done
for agent_file in "$root"/agents/*.md; do
  [ -f "$agent_file" ] || continue
  aname=$(basename "$agent_file" .md)
  [ "$(head -n1 "$agent_file")" = "---" ] || { err "agents/$aname.md: must start with frontmatter"; continue; }
  afm=$(awk 'NR==1{next} /^---$/{exit} {print}' "$agent_file")
  afm_name=$(printf '%s\n' "$afm" | sed -n 's/^name: *//p')
  [ "$afm_name" = "$aname" ] || err "agents/$aname.md: frontmatter name '$afm_name' does not match filename"
  adesc=$(printf '%s\n' "$afm" | sed -n 's/^description: *//p')
  [ -n "$adesc" ] || err "agents/$aname.md: missing description"
  amodel=$(printf '%s\n' "$afm" | sed -n 's/^model: *//p')
  if [ -n "$amodel" ]; then
    case "$amodel" in
      inherit|flash_lite|flash|pro) ;;
      *) err "agents/$aname.md: invalid model '$amodel'" ;;
    esac
  fi
  bad_tools=$(printf '%s\n' "$afm" | awk '
    /^tools:[[:space:]]*$/ { in_tools=1; next }
    in_tools && /^[[:space:]]*-[[:space:]]*/ {
      t=$0; sub(/^[[:space:]]*-[[:space:]]*/, "", t); gsub(/[[:space:]]+$/, "", t)
      if (t !~ /^(read_file|edit_file|write_file|run_command|send_message|search_web)$/) print t
      next
    }
    in_tools && /^[^[:space:]]/ { in_tools=0 }
  ')
  [ -z "$bad_tools" ] || err "agents/$aname.md: invalid tool(s): $bad_tools"
done

# 6. Modular rules validate.
for req_rule in astack-core astack-record astack-testing astack-security; do
  [ -f "$root/rules/$req_rule.md" ] || err "missing rules/$req_rule.md"
done
for rfile in "$root"/rules/astack-*.md; do
  [ -f "$rfile" ] || continue
  rname=$(basename "$rfile")
  [ "$(head -n1 "$rfile")" = "---" ] || { err "rules/$rname: must start with frontmatter"; continue; }
  rfm=$(awk 'NR==1{next} /^---$/{exit} {print}' "$rfile")
  trig=$(printf '%s\n' "$rfm" | sed -n 's/^trigger: *//p')
  case "$trig" in
    always_on|manual) ;;
    glob)
      globs=$(printf '%s\n' "$rfm" | sed -n 's/^globs: *//p')
      [ -n "$globs" ] || err "rules/$rname: glob trigger requires globs string"
      ;;
    model_decision)
      rdesc=$(printf '%s\n' "$rfm" | sed -n 's/^description: *//p')
      [ -n "$rdesc" ] || err "rules/$rname: model_decision trigger requires description"
      ;;
    *) err "rules/$rname: invalid trigger '$trig'" ;;
  esac
done

# 7. Validate hooks.json, mcp_config.json, and assets/board.html.
[ -f "$root/hooks.json" ] || err "missing hooks.json"
if [ -f "$root/hooks.json" ]; then
  h_err=$(python3 -c "
import json, os
h = json.load(open('$root/hooks.json'))
errs = []
for gname, g in h.items():
    for ev in ('SessionStart','PreInvocation','PostInvocation','Stop'):
        if ev in g and not isinstance(g[ev], list): errs.append(f'{gname}.{ev} must be list')
        for item in g.get(ev, []):
            cmd = item.get('command','')
            for tok in cmd.split():
                if tok.startswith('./scripts/') and not os.access(os.path.join('$root', tok[2:]), os.X_OK):
                    errs.append(f'unexecutable hook script: {tok}')
    for ev in ('PreToolUse','PostToolUse'):
        for m in g.get(ev, []):
            if 'matcher' not in m or not isinstance(m.get('hooks'), list): errs.append(f'{gname}.{ev} missing matcher/hooks')
            for item in m.get('hooks', []):
                cmd = item.get('command','')
                for tok in cmd.split():
                    if tok.startswith('./scripts/') and not os.access(os.path.join('$root', tok[2:]), os.X_OK):
                        errs.append(f'unexecutable hook script: {tok}')
print('; '.join(errs))
" 2>/dev/null || echo "hooks.json parse error")
  [ -z "$h_err" ] || err "hooks.json: $h_err"
fi

[ -f "$root/mcp_config.json" ] || err "missing mcp_config.json"
[ -f "$root/assets/board.html" ] || err "missing assets/board.html"
if [ -f "$root/mcp_config.json" ]; then
  mcp_err=$(python3 -c "
import json, os
m = json.load(open('$root/mcp_config.json'))
errs = []
servers = m.get('mcpServers') or {}
if 'state' not in servers: errs.append('missing mcpServers.state')
for sname, s in servers.items():
    env = s.get('env') or {}
    for bad in ('PLUGIN_ROOT','PLUGIN_DATA'):
        if bad in env: errs.append(f'{sname}.env duplicates {bad}')
    for a in s.get('args', []):
        if '\${PLUGIN_ROOT}/' in a:
            rel = a.split('\${PLUGIN_ROOT}/', 1)[1]
            p = os.path.join('$root', rel)
            if not os.access(p, os.X_OK): errs.append(f'unexecutable MCP script: {rel}')
print('; '.join(errs))
" 2>/dev/null || echo "mcp_config.json parse error")
  [ -z "$mcp_err" ] || err "mcp_config.json: $mcp_err"
fi

# 8. Syntax-check all shell and Node scripts, then run automated plugin test suite.
for s in "$root"/scripts/*.sh "$root"/skills/*/scripts/*.sh; do
  [ -f "$s" ] || continue
  bash -n "$s" || err "$s has a syntax error"
done

if command -v node >/dev/null 2>&1; then
  for m in "$root"/scripts/*.mjs "$root"/skills/*/scripts/*.mjs; do
    [ -f "$m" ] || continue
    [ -x "$m" ] || err "$m is not executable"
    node --check "$m" || err "$m has a syntax error"
  done
  if [ "$fail" -eq 0 ]; then
    node "$root/scripts/test-plugin.mjs" || err "scripts/test-plugin.mjs failed"
  fi
else
  err "node is required for .mjs validation and scripts/test-plugin.mjs"
fi

if [ "$fail" -eq 0 ]; then echo "PASS all checks"; fi
exit "$fail"
