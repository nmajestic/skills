#!/usr/bin/env bash
# Validate the Astack repo. Run before committing; CI runs it too.
set -uo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
fail=0
err() { echo "FAIL $*"; fail=1; }

# 1. Manifests are valid JSON and their names/versions match.
for f in .claude-plugin/plugin.json .claude-plugin/marketplace.json .antigravity-plugin/plugin.json; do
  [ -f "$root/$f" ] || { err "missing manifest $f"; continue; }
  python3 -m json.tool "$root/$f" > /dev/null \
    || err "$f is not valid JSON"
done
plugin_name=$(python3 -c "import json;print(json.load(open('$root/.claude-plugin/plugin.json'))['name'])")
plugin_version=$(python3 -c "import json;print(json.load(open('$root/.claude-plugin/plugin.json'))['version'])")
market_version=$(python3 -c "import json;m=json.load(open('$root/.claude-plugin/marketplace.json'));matches=[p for p in m['plugins'] if p['name']=='$plugin_name'];print(matches[0]['version'] if matches else '')")
[ "$plugin_version" = "$market_version" ] \
  || err "version mismatch or missing plugin '$plugin_name': plugin.json $plugin_version, marketplace.json ${market_version:-<missing>}"

agy_check=$(python3 -c "
import json, os, sys
p = '$root/.antigravity-plugin/plugin.json'
d = json.load(open(p))
errs = []
if d.get('name') != '$plugin_name':
    errs.append(f\"name '{d.get('name')}' != '$plugin_name'\")
if d.get('version') != '$plugin_version':
    errs.append(f\"version '{d.get('version')}' != '$plugin_version'\")
sp = d.get('suggestedPrompts')
if sp is not None and (not isinstance(sp, list) or len(sp) > 3):
    errs.append('suggestedPrompts must be a list of <= 3 items')
logo = d.get('logo')
if logo and not os.path.isfile(os.path.join('$root', logo)):
    errs.append(f'logo file missing: {logo}')
print('; '.join(errs))
" 2>/dev/null || echo "validation error")
[ -z "$agy_check" ] || err ".antigravity-plugin/plugin.json: $agy_check"

# 2. Every skill has valid frontmatter, matching folder name, and body <= 24,000 bytes.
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

  # 3. Shared conventions copy is in sync.
  cmp -s "$root/shared/conventions.md" "$dir/references/conventions.md" \
    || err "$name: references/conventions.md is out of sync (run scripts/sync-shared.sh)"

  # 4. Every file a skill points to exists.
  for ref in $(grep -oE '(templates|references)/[a-z0-9_.-]+\.md' "$file" | sort -u); do
    [ -f "$dir/$ref" ] || err "$name: SKILL.md mentions $ref, which does not exist"
  done
  for ref in $(grep -oE 'scripts/[a-z0-9_.-]+\.sh' "$file" | sort -u); do
    [ -f "$dir/$ref" ] || err "$name: SKILL.md mentions $ref, which does not exist"
    [ -x "$dir/$ref" ] || err "$name: $ref is not executable"
  done
done

# 5. The pipeline has exactly the expected skills.
expected="audit implement land plan review run spec verify write-tests"
actual=$(ls "$root/skills" | sort | tr '\n' ' ' | sed 's/ $//')
[ "$actual" = "$expected" ] || err "skills folder has '$actual', expected '$expected'"

# 6. Native Antigravity subagents exist and have valid frontmatter & tool names.
for req_agent in engineering-manager code-reviewer; do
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

# 7. Shell scripts parse.
for s in "$root"/scripts/*.sh "$root"/skills/*/scripts/*.sh; do
  [ -f "$s" ] || continue
  bash -n "$s" || err "$s has a syntax error"
done

if [ "$fail" -eq 0 ]; then echo "PASS all checks"; fi
exit "$fail"
