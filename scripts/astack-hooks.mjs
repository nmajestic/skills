#!/usr/bin/env node
// Deterministic lifecycle hook handler for Astack Antigravity plugin.
// Reads JSON hook payload on stdin and prints JSON decision on stdout. Always exits 0.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function gitExec(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function isSecretFile(filePath) {
  if (!filePath) return false;
  const base = path.basename(String(filePath)).toLowerCase();
  if (base === '.env') return true;
  if (base.startsWith('.env.')) {
    if (base === '.env.example' || base === '.env.sample' || base === '.env.template') return false;
    return true;
  }
  if (base === 'id_rsa' || base === 'id_ed25519' || base === 'id_ecdsa') return true;
  if (base === '.git-credentials' || base === '.netrc') return true;
  if (base.endsWith('.pem') || base.endsWith('.key')) return true;
  return false;
}

function parseKvLine(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

function parseCsvField(val) {
  if (!val || val === 'none' || val === '—') return [];
  return val.split(',').map(s => s.trim().replace(/^`|`$/g, '')).filter(Boolean);
}

function parseRunMd(text) {
  const meta = {};
  const metaLine = text.split(/\r?\n/).find(l => l.includes('State:') && (l.includes('FrozenFiles:') || l.includes('Branch:')));
  if (metaLine) {
    for (const seg of metaLine.replace(/^\s*-\s*/, '').split('|')) {
      const idx = seg.indexOf(':');
      if (idx > 0) meta[seg.slice(0, idx).trim()] = seg.slice(idx + 1).trim().replace(/^`|`$/g, '');
    }
  }
  return {
    state: meta.State || '',
    frozenFiles: parseCsvField(meta.FrozenFiles),
    approvedTestChanges: parseCsvField(meta.ApprovedTestChanges)
  };
}

function resolveAstackContext(cwd) {
  if (!cwd || !fs.existsSync(cwd)) return null;
  const repoRoot = gitExec(cwd, ['rev-parse', '--show-toplevel']);
  if (!repoRoot) return null;
  const commonRaw = gitExec(repoRoot, ['rev-parse', '--git-common-dir']);
  if (!commonRaw) return null;
  const commonAbs = path.isAbsolute(commonRaw) ? commonRaw : path.resolve(repoRoot, commonRaw);
  const branch = gitExec(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const activePath = path.join(commonAbs, 'astack', 'active');

  let active = null;
  let runMeta = { state: '', frozenFiles: [], approvedTestChanges: [] };
  if (fs.existsSync(activePath)) {
    active = parseKvLine(fs.readFileSync(activePath, 'utf8'));
    const runNum = (active.run || '').split('-')[0];
    if (runNum) {
      const runMdPath = path.join(commonAbs, 'astack', 'runs', `${runNum}.md`);
      if (fs.existsSync(runMdPath)) {
        runMeta = parseRunMd(fs.readFileSync(runMdPath, 'utf8'));
      }
    }
  }

  return { repoRoot, commonAbs, branch, active, runMeta };
}

function toRepoRelative(repoRoot, cwd, targetPath) {
  const absTarget = path.isAbsolute(targetPath) ? targetPath : path.resolve(cwd || repoRoot, targetPath);
  let realRoot = repoRoot;
  let realTarget = absTarget;
  try { realRoot = fs.realpathSync(repoRoot); } catch {}
  try {
    const parent = path.dirname(absTarget);
    if (fs.existsSync(parent)) realTarget = path.join(fs.realpathSync(parent), path.basename(absTarget));
  } catch {}
  return path.relative(realRoot, realTarget).split(path.sep).join('/').replace(/^\.\//, '');
}

function handleHook(payload) {
  const event = payload.hookEventName || '';
  const cwd = payload.cwd || (Array.isArray(payload.workspacePaths) ? payload.workspacePaths[0] : '') || process.cwd();
  const ctx = resolveAstackContext(cwd);

  if (event === 'SessionStart') {
    if (ctx?.active?.run) {
      const a = ctx.active;
      const msg = `Active Astack run: ${a.run} on ${a.branch || ctx.branch} (scale=${a.scale || '?'}, pr=${a.pr || 'none'}). Use /run resume or /run status.`;
      return { injectSteps: [{ systemMessage: { systemMessage: msg } }] };
    }
    return {};
  }

  if (event === 'PreToolUse') {
    const toolName = payload.toolCall?.name || '';
    const args = payload.toolCall?.args || {};

    if (toolName === 'read_file') {
      const p = args.Path || args.AbsolutePath || args.path || '';
      if (isSecretFile(p)) {
        return { decision: 'deny', reason: `Astack guardrail: reading secret/credential file '${path.basename(p)}' is blocked.` };
      }
      return { decision: 'allow' };
    }

    if (toolName === 'edit_file' || toolName === 'write_file') {
      const p = args.Path || args.TargetFile || args.path || '';
      if (isSecretFile(p)) {
        return { decision: 'deny', reason: `Astack guardrail: modifying secret/credential file '${path.basename(p)}' is blocked.` };
      }
      if (ctx?.active?.run && ctx.runMeta.frozenFiles.length > 0 && p) {
        const rel = toRepoRelative(ctx.repoRoot, cwd, p);
        const runNum = ctx.active.run.split('-')[0];
        if (ctx.runMeta.frozenFiles.includes(rel) && !ctx.runMeta.approvedTestChanges.includes(rel)) {
          return {
            decision: 'deny',
            reason: `Astack guardrail: '${rel}' is a frozen test file for run ${runNum}. Get EM approval and add it to ApprovedTestChanges first.`
          };
        }
      }
      return { decision: 'allow' };
    }

    if (toolName === 'run_command') {
      const cmd = String(args.CommandLine || args.command || '');

      // Block force push (without --force-with-lease) to main/master
      if (/\bgit\s+push\b/.test(cmd) && !/--force-with-lease\b/.test(cmd) && (/\s--force\b/.test(cmd) || /\s-[A-Za-z]*f\b/.test(cmd))) {
        const targetsDefault = /\b(main|master)\b/.test(cmd) || (ctx && (ctx.branch === 'main' || ctx.branch === 'master'));
        if (targetsDefault) {
          return { decision: 'deny', reason: 'Astack guardrail: force-pushing to main/master is blocked.' };
        }
      }

      // Block destructive git clean -f
      if (/\bgit\s+clean\b/.test(cmd) && (/\s--force\b/.test(cmd) || /\s-[A-Za-z]*f/.test(cmd))) {
        return { decision: 'deny', reason: 'Astack guardrail: destructive git clean -f is blocked.' };
      }

      // Block gh pr review --approve / --request-changes (self-review HTTP 422)
      if (/\bgh\s+pr\s+review\b/.test(cmd) && /(--approve|--request-changes)\b/.test(cmd)) {
        return { decision: 'deny', reason: 'Astack guardrail: use `gh pr comment` instead of `gh pr review --approve/--request-changes` on self-authored PRs.' };
      }

      // Block direct commits to main/master while an Astack run is active
      if (ctx?.active?.run && (ctx.branch === 'main' || ctx.branch === 'master') && /\bgit\s+commit\b/.test(cmd)) {
        const runNum = ctx.active.run.split('-')[0];
        return {
          decision: 'deny',
          reason: `Astack guardrail: active run ${runNum} cannot commit directly to ${ctx.branch}. Checkout ${ctx.active.branch || 'the run branch'} first.`
        };
      }

      return { decision: 'allow' };
    }

    return { decision: 'allow' };
  }

  if (event === 'Stop') {
    if (payload.continuationActive === true || payload.terminationReason !== 'NO_TOOL_CALL' || payload.fullyIdle === false) {
      return { decision: 'allow' };
    }
    if (ctx?.active?.run && !['BLOCKED', 'CANCELLED', 'DONE'].includes(ctx.runMeta.state)) {
      const runNum = ctx.active.run.split('-')[0];
      const wtList = gitExec(ctx.repoRoot, ['worktree', 'list', '--porcelain']);
      if (wtList.includes(`astack-wt/${runNum}/`)) {
        return {
          decision: 'continue',
          reason: `Active Astack run ${runNum} still has leftover worktrees under astack-wt/${runNum}/. Clean them up before stopping.`
        };
      }
    }
    return { decision: 'allow' };
  }

  return {};
}

try {
  const raw = fs.readFileSync(0, 'utf8').trim();
  const payload = raw ? JSON.parse(raw) : {};
  const result = handleHook(payload);
  process.stdout.write(JSON.stringify(result) + '\n');
} catch {
  process.stdout.write('{}\n');
}
