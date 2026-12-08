#!/usr/bin/env bash
# Deterministic repo readiness check for Astack doctor skill.
set -uo pipefail

blocked_reasons=""
warn_count=0
add_block() { blocked_reasons="${blocked_reasons:+$blocked_reasons,}$1"; }
warn() { echo "WARN $*"; warn_count=$((warn_count + 1)); }
pass() { echo "PASS $*"; }
fail() { echo "FAIL $*"; add_block "$1"; }

if ! repo_root="$(git rev-parse --show-toplevel 2>/dev/null)"; then
  echo "FAIL not-a-git-repo (run git init)"
  echo "DOCTOR BLOCKED not-a-git-repo"
  exit 0
fi
cd "$repo_root" || exit 1
pass "git repo: $repo_root"

if origin_url="$(git remote get-url origin 2>/dev/null)"; then
  pass "origin remote: $origin_url"
else
  fail "no-origin-remote"
fi

default_branch="$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|^origin/||' || true)"
if [ -z "$default_branch" ]; then
  if git show-ref --verify --quiet refs/remotes/origin/main || git rev-parse --verify main >/dev/null 2>&1; then
    default_branch="main"
  elif git show-ref --verify --quiet refs/remotes/origin/master || git rev-parse --verify master >/dev/null 2>&1; then
    default_branch="master"
  else
    default_branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo main)"
  fi
fi
current_branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo HEAD)"
pass "branches: current=$current_branch default=$default_branch"

dirty="$(git status --porcelain 2>/dev/null)"
if [ -z "$dirty" ]; then
  pass "working tree clean"
else
  dcount="$(printf '%s\n' "$dirty" | wc -l | tr -d ' ')"
  warn "working tree has $dcount uncommitted change(s)"
fi

wt_leftover="$(git worktree list --porcelain 2>/dev/null | grep -c 'astack-wt/' || true)"
if [ "$wt_leftover" -eq 0 ]; then
  pass "no leftover astack-wt worktrees"
else
  warn "$wt_leftover leftover astack-wt worktree(s) (run git worktree prune)"
fi

# Core CLI tools
for t in git python3 rg; do
  if command -v "$t" >/dev/null 2>&1; then
    pass "tool $t installed"
  else
    [ "$t" = "git" ] && fail "missing-tool:git" || warn "optional tool $t missing"
  fi
done

if command -v node >/dev/null 2>&1; then
  node_ver="$(node -v 2>/dev/null | sed 's/^v//')"
  node_major="${node_ver%%.*}"
  if [ "${node_major:-0}" -ge 18 ] 2>/dev/null; then
    pass "node v$node_ver (>=18)"
  else
    warn "node v$node_ver (<18; Astack MCP/hooks/graph require >=18)"
  fi
else
  warn "node missing (required for MCP server, hooks, and /graph)"
fi

if command -v gh >/dev/null 2>&1; then
  if gh auth status >/dev/null 2>&1; then
    pass "gh installed and authenticated"
  else
    case "${origin_url:-}" in
      *github*) fail "gh-not-authenticated" ;;
      *) warn "gh installed but not authenticated" ;;
    esac
  fi
else
  case "${origin_url:-}" in
    *github*) fail "missing-tool:gh" ;;
    *) warn "gh not installed" ;;
  esac
fi

command -v gitleaks >/dev/null 2>&1 && pass "gitleaks installed" || warn "gitleaks missing (verify falls back to regex scan)"

# Repo instructions
found_instr="$(find . -maxdepth 2 \( -name AGENTS.md -o -name GEMINI.md -o -name CONTRIBUTING.md \) 2>/dev/null | sed 's|^\./||' | sort | tr '\n' ' ' | sed 's/ $//')"
[ -n "$found_instr" ] && pass "instructions: $found_instr" || warn "no AGENTS.md or GEMINI.md found"

# Manifests & language toolchains
[ -f package.json ] && { command -v npm >/dev/null 2>&1 || command -v pnpm >/dev/null 2>&1 && pass "Node package manager available" || warn "package.json present without npm/pnpm"; }
[ -f Cargo.toml ] && { command -v cargo >/dev/null 2>&1 && pass "cargo available" || warn "Cargo.toml present without cargo"; }
[ -f go.mod ] && { command -v go >/dev/null 2>&1 && pass "go available" || warn "go.mod present without go"; }
[ -f pyproject.toml ] && { command -v pytest >/dev/null 2>&1 || command -v ruff >/dev/null 2>&1 && pass "Python test/lint tools available" || warn "pyproject.toml present; check pytest/ruff"; }
dotnet_proj="$(find . -maxdepth 2 \( -name .git -o -name node_modules -o -name obj -o -name bin \) -prune -o \( -name '*.sln' -o -name '*.csproj' \) -print 2>/dev/null | head -n1 || true)"
if [ -n "$dotnet_proj" ]; then
  command -v dotnet >/dev/null 2>&1 && pass "dotnet available" || warn ".NET project present without dotnet"
fi

wf_count="$(find .github/workflows -maxdepth 1 \( -name '*.yml' -o -name '*.yaml' \) 2>/dev/null | wc -l | tr -d ' ')"
[ "$wf_count" -gt 0 ] && pass "CI workflows: $wf_count file(s)" || warn "no .github/workflows/*.yml found"

# Local Astack state
git_common="$(git rev-parse --git-common-dir 2>/dev/null || echo .git)"
[ -f "$git_common/astack/active" ] && pass "active run: $(tr '\n' ' ' < "$git_common/astack/active")" || pass "no active Astack run"
[ -f "$git_common/astack/graph.json" ] && pass "code graph cached ($git_common/astack/graph.json)" || warn "code graph not built yet (run /graph build)"

if [ -n "$blocked_reasons" ]; then
  echo "DOCTOR BLOCKED $blocked_reasons"
elif [ "$warn_count" -gt 0 ]; then
  echo "DOCTOR NEEDS_ATTENTION ($warn_count warning(s))"
else
  echo "DOCTOR READY"
fi
