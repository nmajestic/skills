#!/usr/bin/env bash
# Compact bounded repo snapshot (<=100 lines) for Astack plan stage.
set -uo pipefail

repo_root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$repo_root" || exit 1

# 1. Repo instruction files
instr="$(find . -maxdepth 2 \( -name AGENTS.md -o -name GEMINI.md -o -name CONTRIBUTING.md \) 2>/dev/null | sed 's|^\./||' | sort | tr '\n' ' ' | sed 's/ $//')"
echo "INSTRUCTIONS: ${instr:-none}"

# 2. Tree (max depth 3, pruned, capped at 60)
echo "TREE:"
find . -maxdepth 3 \
  \( -name .git -o -name node_modules -o -name .venv -o -name venv -o -name target -o -name dist -o -name build -o -name .next -o -name vendor -o -name __pycache__ -o -name .record -o -name obj -o -name .vs \) -prune \
  -o -print 2>/dev/null | sed 's|^\./||' | grep -v '^\.$' | sort | head -n 60 | sed 's/^/  /'

# 3. Manifests & CI workflows
manifests="$(find . -maxdepth 3 \( -name .git -o -name node_modules -o -name .venv -o -name venv -o -name target -o -name dist -o -name build -o -name vendor -o -name obj -o -name .vs \) -prune \
  -o \( -name 'package.json' -o -name 'Cargo.toml' -o -name 'pyproject.toml' -o -name 'go.mod' -o -name 'Makefile' -o -name 'justfile' -o -name 'pom.xml' -o -name 'build.gradle*' -o -name 'Gemfile' -o -name '*.sln' -o -name '*.csproj' -o -name 'Directory.Build.props' -o -name 'Directory.Packages.props' -o -name 'global.json' \) -print 2>/dev/null | sed 's|^\./||' | sort)"
workflows="$(find .github/workflows -maxdepth 1 \( -name '*.yml' -o -name '*.yaml' \) 2>/dev/null | sort || true)"
all_manifests="$(printf '%s\n%s\n' "$manifests" "$workflows" | grep -v '^$' | tr '\n' ' ' | sed 's/ $//')"
echo "MANIFESTS: ${all_manifests:-none}"

# 4. Scripts / CI run commands (capped at 30 lines)
echo "SCRIPTS:"
{
  if [ -f package.json ]; then
    if command -v python3 >/dev/null 2>&1; then
      python3 -c '
import json
try:
    d = json.load(open("package.json"))
    for k, v in (d.get("scripts") or {}).items():
        print(f"  pkg.{k}={v}")
except Exception:
    pass
' 2>/dev/null
    else
      awk '/"scripts"[[:space:]]*:/{in_s=1;next} in_s && /\}/{exit} in_s{gsub(/^[[:space:]]+|[",]/,""); print "  pkg." $0}' package.json 2>/dev/null
    fi
  fi
  if [ -f Makefile ]; then
    awk -F: '/^[a-zA-Z0-9_.-]+:/{print "  make " $1}' Makefile 2>/dev/null
  fi
  if printf '%s\n' "$manifests" | grep -qE '\.(sln|csproj)$'; then
    echo "  dotnet build"
    echo "  dotnet test"
  fi
  for wf in $workflows; do
    [ -f "$wf" ] || continue
    grep -E '^[[:space:]]*(-[[:space:]]*)?run:' "$wf" 2>/dev/null | sed "s|^[[:space:]]*[- ]*run:[[:space:]]*|  $wf: |"
  done
} | head -n 30

# 5. Tool availability
check_list="git gh gitleaks"
printf '%s\n' "$all_manifests" | grep -q 'package\.json' && check_list="$check_list node npm pnpm yarn"
printf '%s\n' "$all_manifests" | grep -q 'pyproject\.toml' && check_list="$check_list python3 pytest ruff mypy"
printf '%s\n' "$all_manifests" | grep -q 'Cargo\.toml' && check_list="$check_list cargo rustc"
printf '%s\n' "$all_manifests" | grep -q 'go\.mod' && check_list="$check_list go"
printf '%s\n' "$all_manifests" | grep -q 'Gemfile' && check_list="$check_list ruby bundle"
printf '%s\n' "$all_manifests" | grep -qE 'pom\.xml|build\.gradle' && check_list="$check_list mvn gradle"
printf '%s\n' "$all_manifests" | grep -qE '\.(csproj|sln)|Directory\.Build\.props|global\.json' && check_list="$check_list dotnet"

ok_tools=""
miss_tools=""
for t in $check_list; do
  if command -v "$t" >/dev/null 2>&1; then
    ok_tools="${ok_tools:+$ok_tools }$t"
  else
    miss_tools="${miss_tools:+$miss_tools }$t"
  fi
done
echo "TOOLS OK: ${ok_tools:-none}"
echo "TOOLS MISSING: ${miss_tools:-none}"
