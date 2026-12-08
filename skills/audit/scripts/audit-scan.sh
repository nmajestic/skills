#!/usr/bin/env bash
# Deterministic pre-scan for Astack audit skill.
# Maps hotspots (churn, size, boundaries, untested dirs) and runs dep/secret/sink scans.
#
# Usage:
#   audit-scan.sh [--path <target>] [--focus all|security|bugs|perf|deps|tests]
set -uo pipefail

target_path="."
focus="all"

usage() { sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --path) target_path="${2:-}"; shift 2 ;;
    --focus) focus="${2:-}"; shift 2 ;;
    -h|--help) usage 0 ;;
    *) echo "ERROR unknown flag: $1" >&2; usage 2 ;;
  esac
done

case "$focus" in
  all|security|bugs|perf|deps|tests) ;;
  *) echo "ERROR invalid --focus '$focus' (expected all|security|bugs|perf|deps|tests)" >&2; exit 2 ;;
esac

[ -e "$target_path" ] || { echo "ERROR path not found: $target_path" >&2; exit 2; }

ts="$(date +%Y%m%d-%H%M%S)"
if git_common="$(git rev-parse --git-common-dir 2>/dev/null)"; then
  in_git=1
  audit_dir="$git_common/astack/tmp/audit-$ts"
else
  in_git=0
  audit_dir="${TMPDIR:-/tmp}/astack-audit-$ts"
fi
mkdir -p "$audit_dir"

# 1. Collect candidate files (pruned, non-binary, non-lockfile)
all_files_list="$audit_dir/all_files.txt"
code_files_list="$audit_dir/code_files.txt"
test_files_list="$audit_dir/test_files.txt"

if [ -f "$target_path" ]; then
  printf '%s\n' "${target_path#./}" > "$all_files_list"
else
  find "$target_path" \
    \( -name .git -o -name node_modules -o -name .venv -o -name venv \
       -o -name target -o -name dist -o -name build -o -name .next \
       -o -name vendor -o -name __pycache__ -o -name .record -o -name obj -o -name .vs \) -prune \
    -o -type f -print 2>/dev/null | sed 's|^\./||; s|//*|/|g' | sort > "$all_files_list"
fi

: > "$code_files_list"
: > "$test_files_list"
code_count=0
test_count=0

while IFS= read -r f; do
  [ -n "$f" ] || continue
  base="$(basename "$f")"
  case "$base" in
    package-lock.json|pnpm-lock.yaml|yarn.lock|Cargo.lock|poetry.lock|uv.lock|go.sum|Gemfile.lock|packages.lock.json|\
    *.min.js|*.min.css|*.map|*.png|*.jpg|*.jpeg|*.gif|*.ico|*.webp|*.svg|*.woff|*.woff2|*.ttf|*.eot|\
    *.pdf|*.zip|*.tar|*.gz|*.bz2|*.xz|*.7z|*.exe|*.dll|*.so|*.dylib|*.a|*.o|*.pyc|*.class|*.jar|*.bin|*.wasm|\
    *.pdb|*.nupkg|*.g.cs|*.g.i.cs|*.Designer.cs)
      continue ;;
  esac
  case "$f" in
    bin/Debug/*|bin/Release/*|*/bin/Debug/*|*/bin/Release/*|*.md|*.mdx|*.txt|*.rst|docs/*|*/docs/*)
      continue ;;
    test/*|tests/*|*/test/*|*/tests/*|__tests__/*|*/__tests__/*|spec/*|*/spec/*|\
    Tests/*|Test/*|*/Tests/*|*/Test/*|*.Tests/*|*.Test/*|*/*.Tests/*|*/*.Test/*)
      printf '%s\n' "$f" >> "$test_files_list"
      test_count=$((test_count + 1))
      ;;
    *)
      case "$base" in
        README*|LICENSE*|CHANGELOG*)
          continue ;;
        *.test.*|*.spec.*|*_test.*|test_*.*|*_spec.*|*Tests.cs|*Test.cs|*Specs.cs|*Spec.cs)
          printf '%s\n' "$f" >> "$test_files_list"
          test_count=$((test_count + 1))
          ;;
        *)
          printf '%s\n' "$f" >> "$code_files_list"
          code_count=$((code_count + 1))
          ;;
      esac
      ;;
  esac
done < "$all_files_list"

code_loc=0
if [ "$code_count" -gt 0 ]; then
  code_loc="$(tr '\n' '\0' < "$code_files_list" | xargs -0 wc -l 2>/dev/null | awk '!/ total$/ {s+=$1} END{print s+0}')"
fi

if [ "$code_count" -le 15 ]; then
  scale="S"
elif [ "$code_count" -le 60 ]; then
  scale="M"
else
  scale="L"
fi

echo "AUDIT_DIR=$audit_dir"
echo "SCOPE=$target_path FOCUS=$focus CODE_FILES=$code_count TEST_FILES=$test_count CODE_LOC=$code_loc SCALE=$scale"

# 2. Hotspot Map
echo "CHURN_HOTSPOTS:"
if [ "$in_git" -eq 1 ] && [ "$code_count" -gt 0 ]; then
  git log -n 200 --format= --name-only -- "$target_path" 2>/dev/null \
    | grep -v '^$' \
    | awk 'FILENAME == ARGV[1] {code[$0]=1; next} ($0 in code){cnt[$0]++} END{for(f in cnt) printf "%d %s\n", cnt[f], f}' "$code_files_list" - \
    | sort -rn | head -n 12 | sed 's/^/  /' || true
else
  echo "  none"
fi

echo "LARGEST_FILES:"
if [ "$code_count" -gt 0 ]; then
  tr '\n' '\0' < "$code_files_list" | xargs -0 wc -l 2>/dev/null \
    | awk '!/ total$/ {n=$1; sub(/^[[:space:]]*[0-9]+[[:space:]]+/, ""); printf "%d %s\n", n, $0}' \
    | sort -rn | head -n 10 | sed 's/^/  /'
else
  echo "  none"
fi

echo "BOUNDARY_FILES:"
boundary_out="$(grep -iE '(^|/|_|-)(auth|login|token|session|perm|acl|route|api|handler|controller|middleware|server|cli|cmd|parser|sql|db|query|upload|webhook|crypto|config|env)([^a-z0-9]|$)' "$code_files_list" 2>/dev/null | head -n 15 || true)"
if [ -n "$boundary_out" ]; then
  printf '%s\n' "$boundary_out" | sed 's/^/  /'
else
  echo "  none"
fi

echo "UNTESTED_DIRS:"
untested_out="$(awk '
  FILENAME == ARGV[1] { tests[++tcount]=$0; next }
  {
    d=$0; sub(/\/[^\/]+$/, "", d)
    if (d == $0) d = "."
    dir_cnt[d]++
    stem=$0; sub(/^.*\//, "", stem); sub(/\.[^.]+$/, "", stem)
    dir_stems[d] = dir_stems[d] " " stem " "
  }
  END {
    emitted=0
    for (d in dir_cnt) {
      if (dir_cnt[d] < 2) continue
      has_test=0
      base_d=d; sub(/^.*\//, "", base_d)
      for (i=1; i<=tcount; i++) {
        tf=tests[i]
        if (d != "." && index(tf, d "/") == 1) { has_test=1; break }
        if (d != "." && base_d != "" && index(tf, base_d) > 0) { has_test=1; break }
        tbase=tf; sub(/^.*\//, "", tbase); sub(/\.[^.]+$/, "", tbase)
        gsub(/(^test_|_test$|\.test$|\.spec$|_spec$|Tests?$|Specs?$)/, "", tbase)
        if (length(tbase) > 2 && index(dir_stems[d], " " tbase " ") > 0) { has_test=1; break }
      }
      if (!has_test) {
        printf "  %s (%d code files)\n", d, dir_cnt[d]
        emitted++
        if (emitted >= 10) break
      }
    }
  }
' "$test_files_list" "$code_files_list" | sort)"
if [ -n "$untested_out" ]; then
  printf '%s\n' "$untested_out"
else
  echo "  none"
fi

# 3a. Dependency CVE scan
if [ "$focus" = "all" ] || [ "$focus" = "deps" ] || [ "$focus" = "security" ]; then
  deps_log="$audit_dir/deps-audit.log"
  : > "$deps_log"
  found_manifest=0

  if [ -f "$target_path/package.json" ] || [ -f "package.json" ]; then
    found_manifest=1
    if [ -f "pnpm-lock.yaml" ] && command -v pnpm >/dev/null 2>&1; then
      if pnpm audit --prod >>"$deps_log" 2>&1; then echo "DEPS pnpm: PASS"; else echo "DEPS pnpm: FAIL see $deps_log"; fi
    elif [ -f "package-lock.json" ] && command -v npm >/dev/null 2>&1; then
      if npm audit --omit=dev >>"$deps_log" 2>&1; then echo "DEPS npm: PASS"; else echo "DEPS npm: FAIL see $deps_log"; fi
    else
      echo "DEPS node: SKIPPED missing lockfile or npm/pnpm"
    fi
  fi
  if [ -f "$target_path/Cargo.toml" ] || [ -f "Cargo.toml" ]; then
    found_manifest=1
    if command -v cargo-audit >/dev/null 2>&1 || cargo audit --version >/dev/null 2>&1; then
      if cargo audit >>"$deps_log" 2>&1; then echo "DEPS cargo-audit: PASS"; else echo "DEPS cargo-audit: FAIL see $deps_log"; fi
    else
      echo "DEPS cargo-audit: SKIPPED cargo-audit not installed"
    fi
  fi
  if [ -f "$target_path/pyproject.toml" ] || [ -f "pyproject.toml" ] || ls "$target_path"/requirements*.txt requirements*.txt >/dev/null 2>&1; then
    found_manifest=1
    if command -v pip-audit >/dev/null 2>&1; then
      if pip-audit >>"$deps_log" 2>&1; then echo "DEPS pip-audit: PASS"; else echo "DEPS pip-audit: FAIL see $deps_log"; fi
    else
      echo "DEPS pip-audit: SKIPPED pip-audit not installed"
    fi
  fi
  if [ -f "$target_path/go.mod" ] || [ -f "go.mod" ]; then
    found_manifest=1
    if command -v govulncheck >/dev/null 2>&1; then
      if govulncheck ./... >>"$deps_log" 2>&1; then echo "DEPS govulncheck: PASS"; else echo "DEPS govulncheck: FAIL see $deps_log"; fi
    else
      echo "DEPS govulncheck: SKIPPED govulncheck not installed"
    fi
  fi
  if [ -f "$target_path/Gemfile.lock" ] || [ -f "Gemfile.lock" ]; then
    found_manifest=1
    if command -v bundle-audit >/dev/null 2>&1; then
      if bundle-audit check >>"$deps_log" 2>&1; then echo "DEPS bundle-audit: PASS"; else echo "DEPS bundle-audit: FAIL see $deps_log"; fi
    else
      echo "DEPS bundle-audit: SKIPPED bundle-audit not installed"
    fi
  fi
  dotnet_manifest="$(find "$target_path" . -maxdepth 3 \( -name .git -o -name node_modules -o -name obj -o -name bin \) -prune -o \( -name '*.sln' -o -name '*.csproj' \) -print 2>/dev/null | head -n1 || true)"
  if [ -n "$dotnet_manifest" ]; then
    found_manifest=1
    if command -v dotnet >/dev/null 2>&1; then
      if dotnet list "$dotnet_manifest" package --vulnerable --include-transitive >>"$deps_log" 2>&1 && ! grep -qi 'has the following vulnerable packages' "$deps_log"; then
        echo "DEPS dotnet: PASS"
      else
        echo "DEPS dotnet: FAIL see $deps_log"
      fi
    else
      echo "DEPS dotnet: SKIPPED dotnet not installed"
    fi
  fi
  [ "$found_manifest" -eq 0 ] && echo "DEPS SKIPPED no manifests found"
fi

# 3b. Redacted secrets scan
if [ "$focus" = "all" ] || [ "$focus" = "security" ]; then
  secrets_log="$audit_dir/secrets.log"
  : > "$secrets_log"
  if command -v gitleaks >/dev/null 2>&1; then
    gitleaks_json="$audit_dir/gitleaks.tmp.json"
    gitleaks detect --no-git --source "$target_path" --no-banner --redact --report-format json --report-path "$gitleaks_json" >/dev/null 2>&1 || true
    if [ -s "$gitleaks_json" ] && command -v python3 >/dev/null 2>&1; then
      python3 -c '
import json, sys
try:
    items = json.load(open(sys.argv[1])) or []
    for it in items:
        f = it.get("File", "?")
        l = it.get("StartLine", 0)
        print(f"{f}:{l} [REDACTED SECRET MATCH]")
except Exception:
    pass
' "$gitleaks_json" > "$secrets_log"
    fi
    rm -f "$gitleaks_json"
  fi
  if [ ! -s "$secrets_log" ] && [ -s "$all_files_list" ]; then
    while IFS= read -r sf; do
      [ -f "$sf" ] || continue
      case "$sf" in
        *.png|*.jpg|*.jpeg|*.gif|*.ico|*.woff*|*.pdf|*.zip|*.gz|*.wasm|*.bin) continue ;;
      esac
      awk -v fname="$sf" '
        /(AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]+|AIza[0-9A-Za-z_-]{35}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/ {
          printf "%s:%d [REDACTED SECRET MATCH]\n", fname, NR
        }
      ' "$sf" >> "$secrets_log" 2>/dev/null || true
    done < "$all_files_list"
  fi
  if [ ! -s "$secrets_log" ]; then
    echo "SECRETS PASS"
  else
    scount="$(wc -l < "$secrets_log" | tr -d ' ')"
    echo "SECRETS FAIL $scount match(es) see $secrets_log"
  fi
fi

# 3c. High-risk code sinks
sinks_log="$audit_dir/sinks.log"
: > "$sinks_log"
sec_cnt=0
rel_cnt=0
perf_cnt=0

run_sink_grep() {
  local tag="$1"
  local pat="$2"
  local tmp_out="$audit_dir/sink_${tag}.tmp"
  : > "$tmp_out"
  if [ "$code_count" -eq 0 ]; then
    echo 0
    return 0
  fi
  if command -v rg >/dev/null 2>&1; then
    tr '\n' '\0' < "$code_files_list" | xargs -0 rg -n --no-heading -e "$pat" 2>/dev/null > "$tmp_out" || true
  else
    tr '\n' '\0' < "$code_files_list" | xargs -0 grep -nE "$pat" 2>/dev/null > "$tmp_out" || true
  fi
  awk -v t="$tag" '{print "[" t "] " substr($0, 1, 140)}' "$tmp_out" >> "$sinks_log"
  local c
  c="$(wc -l < "$tmp_out" | tr -d ' ')"
  rm -f "$tmp_out"
  echo "$c"
}

if [ "$focus" = "all" ] || [ "$focus" = "security" ]; then
  sec_pat='eval\(|new Function|dangerouslySetInnerHTML|innerHTML[[:space:]]*=|shell[[:space:]]*=[[:space:]]*True|os\.system\(|child_process|unsafe[[:space:]]*\{|pickle\.loads?\(|yaml\.load\(|rejectUnauthorized.*false|InsecureSkipVerify|chmod[[:space:]]+777|SELECT .*\+|INSERT .*\+|DELETE .*\+|BinaryFormatter|Process\.Start\(|TypeNameHandling\.All|ServerCertificateCustomValidationCallback|FromSqlRaw\('
  sec_cnt="$(run_sink_grep "security" "$sec_pat")"
fi
if [ "$focus" = "all" ] || [ "$focus" = "bugs" ]; then
  rel_pat='catch[[:space:]]*\([^)]*\)[[:space:]]*\{[[:space:]]*\}|catch[[:space:]]*\{[[:space:]]*\}|except[^:]*:[[:space:]]*pass|\.unwrap\(\)|panic!\(|TODO:|FIXME:|HACK:|XXX:'
  rel_cnt="$(run_sink_grep "reliability" "$rel_pat")"
fi
if [ "$focus" = "all" ] || [ "$focus" = "perf" ]; then
  perf_pat='readFileSync|writeFileSync|execSync|spawnSync|SELECT \*|Thread\.Sleep\('
  perf_cnt="$(run_sink_grep "perf" "$perf_pat")"
fi

total_sinks=$((sec_cnt + rel_cnt + perf_cnt))
echo "SINKS total=$total_sinks (security=$sec_cnt reliability=$rel_cnt perf=$perf_cnt)"
if [ "$total_sinks" -gt 0 ]; then
  head -n 20 "$sinks_log" | awk '{print "  " substr($0, 1, 120)}'
fi
