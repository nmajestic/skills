#!/usr/bin/env node
// Zero-dependency stdio MCP server for Astack state, telemetry, codebase graph, and Board UI.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildGraph, loadOrBuildGraph, queryGraph, resolveRepoRoot } from '../skills/graph/scripts/code-graph.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = process.env.PLUGIN_ROOT || path.resolve(__dirname, '..');
const PLUGIN_DATA = process.env.PLUGIN_DATA || path.join(os.tmpdir(), 'astack-data');
const BOARD_HTML_PATH = path.join(PLUGIN_ROOT, 'assets', 'board.html');

function gitExec(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function getCommonDir(repoRoot) {
  const raw = gitExec(repoRoot, ['rev-parse', '--git-common-dir']);
  if (!raw) return path.join(repoRoot, '.git');
  return path.isAbsolute(raw) ? raw : path.resolve(repoRoot, raw);
}

function detectDefaultBranch(repoRoot) {
  const sym = gitExec(repoRoot, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).replace(/^origin\//, '');
  if (sym) return sym;
  if (gitExec(repoRoot, ['rev-parse', '--verify', 'main'])) return 'main';
  if (gitExec(repoRoot, ['rev-parse', '--verify', 'master'])) return 'master';
  return 'main';
}

function nextRunNumber(repoRoot) {
  let max = 0;
  const refsRaw = gitExec(repoRoot, ['for-each-ref', '--format=%(refname)']);
  for (const r of refsRaw.split(/\r?\n/).filter(Boolean)) {
    const ls = gitExec(repoRoot, ['ls-tree', '--name-only', r, '.record/']);
    for (const entry of ls.split(/\r?\n/).filter(Boolean)) {
      const m = path.posix.basename(entry).match(/^(\d{4})/);
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  const recDir = path.join(repoRoot, '.record');
  if (fs.existsSync(recDir)) {
    for (const d of fs.readdirSync(recDir)) {
      const m = d.match(/^(\d{4})/);
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  return String(max + 1).padStart(4, '0');
}

function parseKv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    const idx = t.indexOf('=');
    if (idx > 0) out[t.slice(0, idx).trim()] = t.slice(idx + 1).trim();
  }
  return out;
}

function serializeKv(obj) {
  return Object.entries(obj).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
}

function parseRunMd(text) {
  const lines = text.split(/\r?\n/);
  const titleLine = lines.find(l => l.startsWith('# ')) || '# Run';
  const metaLineIdx = lines.findIndex(l => l.startsWith('- Branch:') || l.includes('State:'));
  const meta = {};
  if (metaLineIdx >= 0) {
    for (const seg of lines[metaLineIdx].replace(/^\s*-\s*/, '').split('|')) {
      const idx = seg.indexOf(':');
      if (idx > 0) meta[seg.slice(0, idx).trim()] = seg.slice(idx + 1).trim().replace(/^`|`$/g, '');
    }
  }
  const logEntries = [];
  let inLog = false;
  for (const l of lines) {
    if (/^##\s+Log\b/i.test(l)) { inLog = true; continue; }
    if (inLog && l.startsWith('## ')) break;
    if (inLog && l.startsWith('|') && !l.startsWith('|---') && !/^|\s*Stage\/ID\s*\|/i.test(l) && !/^\|\s*Stage\/ID\s*\|/i.test(l)) {
      const cols = l.split('|').slice(1, -1).map(c => c.trim());
      if (cols.length >= 2) logEntries.push({ stage: cols[0], status: cols[1], note: cols[2] || '' });
    }
  }
  return {
    title: titleLine,
    metaLineIdx,
    meta: {
      branch: meta.Branch || '',
      scale: meta.Scale || 'S',
      state: meta.State || 'RUNNING',
      pr: meta.PR || 'none',
      frozenCommit: meta.FrozenCommit || 'none',
      frozenFiles: meta.FrozenFiles || 'none',
      budget: meta.Budget || '0/0',
      approvedTestChanges: meta.ApprovedTestChanges || 'none'
    },
    logEntries
  };
}

function formatMetaLine(m) {
  return `- Branch: ${m.branch} | Scale: ${m.scale} | State: ${m.state} | PR: ${m.pr} | FrozenCommit: ${m.frozenCommit} | FrozenFiles: ${m.frozenFiles} | Budget: ${m.budget} | ApprovedTestChanges: ${m.approvedTestChanges}`;
}

function appendHistory(entry) {
  try {
    fs.mkdirSync(PLUGIN_DATA, { recursive: true });
    fs.appendFileSync(path.join(PLUGIN_DATA, 'history.jsonl'), JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
  } catch {
    // Non-fatal
  }
}

function loadKnownRepos() {
  try {
    const p = path.join(PLUGIN_DATA, 'repos.json');
    if (!fs.existsSync(p)) return [];
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function recordKnownRepo(repoRoot) {
  try {
    if (!repoRoot) return;
    if (!gitExec(repoRoot, ['rev-parse', '--git-dir'])) return;
    fs.mkdirSync(PLUGIN_DATA, { recursive: true });
    const p = path.join(PLUGIN_DATA, 'repos.json');
    const existing = loadKnownRepos().filter(r => r && r.path && r.path !== repoRoot);
    const updated = [{ name: path.basename(repoRoot) || repoRoot, path: repoRoot, lastSeen: new Date().toISOString() }, ...existing].slice(0, 12);
    fs.writeFileSync(p, JSON.stringify(updated, null, 2));
  } catch {
    // Non-fatal
  }
}

function enrichGraphHubs(repoRoot, baseResult) {
  if (!baseResult || baseResult.error) return baseResult;
  const { graph } = loadOrBuildGraph(repoRoot, false);
  const focusSet = new Set();
  for (const item of (baseResult.fanIn || [])) if (item?.path) focusSet.add(item.path);
  for (const item of (baseResult.fanOut || [])) if (item?.path) focusSet.add(item.path);
  for (const ep of (baseResult.entrypoints || [])) focusSet.add(ep);
  for (const cyc of (baseResult.cycles || [])) {
    if (Array.isArray(cyc)) for (const f of cyc) focusSet.add(f);
  }

  const allEdges = Array.isArray(graph.edges) ? graph.edges : [];
  const induced = [];
  const edgeKeys = new Set();
  const pushEdge = (e) => {
    const key = `${e.from}->${e.to}:${e.type || 'import'}`;
    if (!edgeKeys.has(key) && induced.length < 80) {
      edgeKeys.add(key);
      induced.push({ from: e.from, to: e.to, type: e.type || 'import' });
    }
  };

  for (const e of allEdges) {
    if (focusSet.has(e.from) && focusSet.has(e.to)) pushEdge(e);
  }

  if (induced.length < 12) {
    const topNodes = new Set([
      ...(baseResult.fanIn || []).slice(0, 6).map(x => x.path),
      ...(baseResult.fanOut || []).slice(0, 6).map(x => x.path)
    ].filter(Boolean));
    for (const e of allEdges) {
      if (topNodes.has(e.from) || topNodes.has(e.to)) {
        pushEdge(e);
        if (induced.length >= 80) break;
      }
    }
  }

  const files = Object.keys(graph.nodes || {}).sort().slice(0, 300);
  const nodeInfo = {};
  for (const e of induced) {
    focusSet.add(e.from);
    focusSet.add(e.to);
  }
  for (const f of focusSet) {
    const n = graph.nodes?.[f];
    if (n) {
      nodeInfo[f] = {
        in: (n.importedBy || []).length,
        out: (n.imports || []).length,
        role: n.role || 'code'
      };
    }
  }

  return {
    ...baseResult,
    subgraphEdges: induced,
    nodeInfo,
    files,
    builtAt: graph.builtAt,
    commit: graph.commit
  };
}

function checkFrozenTestsImpl(repoRoot) {
  const common = getCommonDir(repoRoot);
  const activePath = path.join(common, 'astack', 'active');
  if (!fs.existsSync(activePath)) return { ok: true, frozenCommit: 'none', violated: [], approved: [] };
  const active = parseKv(fs.readFileSync(activePath, 'utf8'));
  const runNum = (active.run || '').split('-')[0];
  const runMdPath = path.join(common, 'astack', 'runs', `${runNum}.md`);
  if (!fs.existsSync(runMdPath)) return { ok: true, frozenCommit: 'none', violated: [], approved: [] };
  const { meta } = parseRunMd(fs.readFileSync(runMdPath, 'utf8'));
  if (!meta.frozenCommit || meta.frozenCommit === 'none' || !meta.frozenFiles || meta.frozenFiles === 'none') {
    return { ok: true, frozenCommit: meta.frozenCommit || 'none', violated: [], approved: [] };
  }
  const frozen = meta.frozenFiles.split(',').map(s => s.trim()).filter(Boolean);
  const approved = meta.approvedTestChanges === 'none' ? [] : meta.approvedTestChanges.split(',').map(s => s.trim()).filter(Boolean);
  const changed = gitExec(repoRoot, ['diff', '--name-only', `${meta.frozenCommit}..HEAD`]).split(/\r?\n/).filter(Boolean);
  const violated = frozen.filter(f => changed.includes(f) && !approved.includes(f));
  return { ok: violated.length === 0, frozenCommit: meta.frozenCommit, violated, approved };
}

function getRunStateImpl(repoPath) {
  const repoRoot = resolveRepoRoot(repoPath || process.cwd());
  recordKnownRepo(repoRoot);
  const common = getCommonDir(repoRoot);
  const branch = gitExec(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'HEAD';
  const defaultBranch = detectDefaultBranch(repoRoot);
  const dirtyLines = gitExec(repoRoot, ['status', '--porcelain']).split(/\r?\n/).filter(Boolean);

  const headRaw = gitExec(repoRoot, ['log', '-1', '--format=%h%x1f%s%x1f%cr']);
  let headCommit = null;
  if (headRaw) {
    const [sha, subject, relativeTime] = headRaw.split('\x1f');
    if (sha) headCommit = { sha, subject: subject || '', relativeTime: relativeTime || '' };
  }

  const recentRaw = gitExec(repoRoot, ['log', '-n', '8', '--format=%h%x1f%s%x1f%cr%x1f%an']);
  const recentCommits = recentRaw
    ? recentRaw.split(/\r?\n/).filter(Boolean).map((line) => {
        const [sha, subject, relativeTime, author] = line.split('\x1f');
        return { sha: sha || '', subject: subject || '', relativeTime: relativeTime || '', author: author || '' };
      }).filter(c => c.sha)
    : [];

  const activePath = path.join(common, 'astack', 'active');
  let active = null;
  let runMeta = null;
  let logEntries = [];
  if (fs.existsSync(activePath)) {
    active = parseKv(fs.readFileSync(activePath, 'utf8'));
    const runNum = (active.run || '').split('-')[0];
    const runMdPath = path.join(common, 'astack', 'runs', `${runNum}.md`);
    if (fs.existsSync(runMdPath)) {
      const parsed = parseRunMd(fs.readFileSync(runMdPath, 'utf8'));
      runMeta = parsed.meta;
      logEntries = parsed.logEntries;
    }
  }

  const recordFiles = [];
  const recDir = path.join(repoRoot, '.record');
  if (fs.existsSync(recDir)) {
    for (const d of fs.readdirSync(recDir).sort()) {
      const full = path.join(recDir, d);
      if (fs.statSync(full).isDirectory()) {
        recordFiles.push({ run: d, files: fs.readdirSync(full).sort() });
      }
    }
  }

  return {
    repoRoot,
    branch,
    defaultBranch,
    clean: dirtyLines.length === 0,
    dirtyCount: dirtyLines.length,
    headCommit,
    recentCommits,
    knownRepos: loadKnownRepos(),
    active,
    runMeta,
    logEntries,
    frozenStatus: checkFrozenTestsImpl(repoRoot),
    recordFiles
  };
}

function initRunImpl(args) {
  const repoRoot = resolveRepoRoot(args.repoPath || process.cwd());
  recordKnownRepo(repoRoot);
  const common = getCommonDir(repoRoot);
  const astackDir = path.join(common, 'astack');
  const runsDir = path.join(astackDir, 'runs');
  fs.mkdirSync(runsDir, { recursive: true });

  const runNum = (args.runId && String(args.runId).match(/^\d{4}/)?.[0]) || nextRunNumber(repoRoot);
  const slug = args.slug || (args.runId && String(args.runId).replace(/^\d{4}-?/, '')) || 'change';
  const runName = `${runNum}-${slug}`;
  const branch = args.branch || gitExec(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']) || `feat/${slug}`;
  const scale = args.scale || 'S';

  const activeObj = { run: runName, branch, scale, pr: 'none', return_to: 'review' };
  fs.writeFileSync(path.join(astackDir, 'active'), serializeKv(activeObj));

  const runMdPath = path.join(runsDir, `${runNum}.md`);
  const meta = {
    branch, scale, state: 'RUNNING', pr: 'none',
    frozenCommit: 'none', frozenFiles: 'none', budget: '0/0', approvedTestChanges: 'none'
  };
  const content = [
    `# Run ${runName}`,
    formatMetaLine(meta),
    '',
    '## Log',
    '| Stage/ID | Status/SHA | Note |',
    '|---|---|---|',
    `| init | RUNNING | scale=${scale} |`,
    ''
  ].join('\n');
  fs.writeFileSync(runMdPath, content);

  appendHistory({ repo: path.basename(repoRoot), run: runName, stage: 'init', status: 'RUNNING', note: `branch=${branch} scale=${scale}` });
  return { ok: true, run: runName, runNum, branch, scale, activePath: path.join(astackDir, 'active'), runMdPath };
}

function logRunEventImpl(args) {
  const repoRoot = resolveRepoRoot(args.repoPath || process.cwd());
  recordKnownRepo(repoRoot);
  const common = getCommonDir(repoRoot);
  const activePath = path.join(common, 'astack', 'active');
  const active = fs.existsSync(activePath) ? parseKv(fs.readFileSync(activePath, 'utf8')) : {};
  const runNum = (args.runId && String(args.runId).match(/^\d{4}/)?.[0]) || (active.run || '').split('-')[0];
  if (!runNum) throw new Error('No active run and no runId supplied');

  const runMdPath = path.join(common, 'astack', 'runs', `${runNum}.md`);
  let text = fs.existsSync(runMdPath) ? fs.readFileSync(runMdPath, 'utf8') : `# Run ${active.run || runNum}\n${formatMetaLine({ branch: active.branch || '', scale: active.scale || 'S', state: 'RUNNING', pr: 'none', frozenCommit: 'none', frozenFiles: 'none', budget: '0/0', approvedTestChanges: 'none' })}\n\n## Log\n| Stage/ID | Status/SHA | Note |\n|---|---|---|\n`;
  const parsed = parseRunMd(text);
  const m = parsed.meta;

  if (args.state) m.state = args.state;
  if (args.pr) { m.pr = args.pr; active.pr = args.pr; }
  if (args.returnTo) active.return_to = args.returnTo;
  if (args.frozenCommit) m.frozenCommit = args.frozenCommit;
  if (args.frozenFiles) m.frozenFiles = args.frozenFiles;
  if (args.budget) m.budget = args.budget;
  if (args.addApprovedTestChange) {
    const cur = m.approvedTestChanges === 'none' ? [] : m.approvedTestChanges.split(',').map(s => s.trim()).filter(Boolean);
    if (!cur.includes(args.addApprovedTestChange)) cur.push(args.addApprovedTestChange);
    m.approvedTestChanges = cur.join(',');
  }

  const lines = text.trimEnd().split(/\r?\n/);
  if (parsed.metaLineIdx >= 0) lines[parsed.metaLineIdx] = formatMetaLine(m);
  const cleanNote = String(args.note || '').replace(/\|/g, '/').replace(/\r?\n/g, ' ').trim();
  lines.push(`| ${args.stage} | ${args.status} | ${cleanNote} |`);
  fs.writeFileSync(runMdPath, lines.join('\n') + '\n');

  if (Object.keys(active).length > 0) {
    fs.writeFileSync(activePath, serializeKv(active));
  }
  appendHistory({ repo: path.basename(repoRoot), run: active.run || runNum, stage: args.stage, status: args.status, note: cleanNote });
  return { ok: true, run: active.run || runNum, meta: m, logged: { stage: args.stage, status: args.status, note: cleanNote } };
}

function listRunsImpl(args) {
  const repoRoot = resolveRepoRoot(args.repoPath || process.cwd());
  const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100);
  const st = getRunStateImpl(repoRoot);
  const histPath = path.join(PLUGIN_DATA, 'history.jsonl');
  let history = [];
  if (fs.existsSync(histPath)) {
    const lines = fs.readFileSync(histPath, 'utf8').split(/\r?\n/).filter(Boolean);
    history = lines.slice(-limit).reverse().map(l => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  }
  return { repoRoot, recordRuns: st.recordFiles, history, knownRepos: loadKnownRepos() };
}

const TOOLS = [
  {
    name: 'open_board',
    description: 'Open the interactive Astack Board view showing live pipeline run state, logs, history, and interactive codebase dependency graph.',
    inputSchema: { type: 'object', properties: { repoPath: { type: 'string' } }, additionalProperties: false },
    _meta: {
      ui: { resourceUri: 'ui://astack/board.html' },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Astack Board' },
          { type: 'global', title: 'Astack Board' }
        ]
      }
    }
  },
  {
    name: 'get_run_state',
    description: 'Inspect git status, active Astack run metadata, frozen-test state, stage logs, and .record/ files in one call.',
    inputSchema: { type: 'object', properties: { repoPath: { type: 'string' } }, additionalProperties: false }
  },
  {
    name: 'init_run',
    description: 'Initialize a new Astack run in <git-common-dir>/astack/active and runs/NNNN.md.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string' },
        runId: { type: 'string' },
        slug: { type: 'string' },
        branch: { type: 'string' },
        scale: { type: 'string', enum: ['S', 'M', 'L'] }
      },
      additionalProperties: false
    }
  },
  {
    name: 'log_run_event',
    description: 'Atomically update active/runs metadata (state, PR, frozen tests, approved test changes) and append a log row.',
    inputSchema: {
      type: 'object',
      required: ['stage', 'status'],
      properties: {
        repoPath: { type: 'string' },
        runId: { type: 'string' },
        stage: { type: 'string' },
        status: { type: 'string' },
        note: { type: 'string' },
        state: { type: 'string' },
        pr: { type: 'string' },
        returnTo: { type: 'string' },
        frozenCommit: { type: 'string' },
        frozenFiles: { type: 'string' },
        budget: { type: 'string' },
        addApprovedTestChange: { type: 'string' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'check_frozen_tests',
    description: 'Check git diff against FrozenCommit, FrozenFiles, and ApprovedTestChanges for the active run.',
    inputSchema: { type: 'object', properties: { repoPath: { type: 'string' } }, additionalProperties: false }
  },
  {
    name: 'list_runs',
    description: 'List .record/ runs in the workspace and recent cross-repo run telemetry from history.jsonl.',
    inputSchema: {
      type: 'object',
      properties: { repoPath: { type: 'string' }, limit: { type: 'integer' } },
      additionalProperties: false
    }
  },
  {
    name: 'graph_build',
    description: 'Index workspace source files, imports, exported symbols, test links, hubs, and dependency cycles into graph.json.',
    inputSchema: {
      type: 'object',
      properties: { repoPath: { type: 'string' }, targetPath: { type: 'string' } },
      additionalProperties: false
    }
  },
  {
    name: 'graph_query',
    description: 'Traverse the codebase graph (summary, neighbors, impact blast radius, path, symbol lookup, hubs/cycles, or mermaid).',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        repoPath: { type: 'string' },
        action: { type: 'string', enum: ['summary', 'neighbors', 'impact', 'path', 'symbol', 'hubs', 'mermaid'] },
        target: { type: 'string' },
        to: { type: 'string' },
        depth: { type: 'integer' },
        dir: { type: 'string', enum: ['in', 'out', 'both'] },
        top: { type: 'integer' }
      },
      additionalProperties: false
    }
  }
];

function toolResponse(structuredContent, summaryText) {
  return {
    content: [{ type: 'text', text: summaryText || JSON.stringify(structuredContent, null, 2) }],
    structuredContent
  };
}

function handleRequest(req) {
  const { id, method, params = {} } = req;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params.protocolVersion || '2025-03-26',
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'astack-state', version: '0.4.0' }
      }
    };
  }

  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'notifications/initialized') return null;

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }

  if (method === 'tools/call') {
    const name = params.name;
    const args = params.arguments || {};
    try {
      let out;
      if (name === 'open_board') {
        const runState = getRunStateImpl(args.repoPath);
        const runs = listRunsImpl({ repoPath: args.repoPath, limit: 10 });
        const { graph } = loadOrBuildGraph(runState.repoRoot, false);
        const hubs = queryGraph(runState.repoRoot, { action: 'hubs', top: 10 });
        const graphSummary = enrichGraphHubs(runState.repoRoot, hubs);
        const payload = { runState, runs, graphSummary: { ...graphSummary, stats: graph.stats } };
        const text = runState.active
          ? `Astack Board: active run ${runState.active.run} (${runState.runMeta?.state || 'RUNNING'}) on ${runState.branch}; graph files=${graph.stats.files}`
          : `Astack Board: no active run on ${runState.branch}; graph files=${graph.stats.files}`;
        out = toolResponse(payload, text);
      } else if (name === 'get_run_state') {
        const res = getRunStateImpl(args.repoPath);
        out = toolResponse(res);
      } else if (name === 'init_run') {
        const res = initRunImpl(args);
        out = toolResponse(res);
      } else if (name === 'log_run_event') {
        const res = logRunEventImpl(args);
        out = toolResponse(res);
      } else if (name === 'check_frozen_tests') {
        const res = checkFrozenTestsImpl(resolveRepoRoot(args.repoPath || process.cwd()));
        out = toolResponse(res);
      } else if (name === 'list_runs') {
        const res = listRunsImpl(args);
        out = toolResponse(res);
      } else if (name === 'graph_build') {
        const repoRoot = resolveRepoRoot(args.repoPath || process.cwd());
        recordKnownRepo(repoRoot);
        const res = queryGraph(repoRoot, { action: 'build', path: args.targetPath || '.' });
        if (res && res.summary && !res.error) {
          res.summary = enrichGraphHubs(repoRoot, res.summary);
        }
        out = toolResponse(res);
      } else if (name === 'graph_query') {
        const repoRoot = resolveRepoRoot(args.repoPath || process.cwd());
        recordKnownRepo(repoRoot);
        let res = queryGraph(repoRoot, args);
        const act = args.action || 'summary';
        if ((act === 'hubs' || act === 'summary') && res && !res.error) {
          res = enrichGraphHubs(repoRoot, res);
        }
        out = toolResponse(res);
      } else {
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${name}` } };
      }
      return { jsonrpc: '2.0', id, result: out };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: { isError: true, content: [{ type: 'text', text: err.message || String(err) }] }
      };
    }
  }

  if (method === 'resources/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        resources: [
          { uri: 'astack://dashboard', name: 'Astack Dashboard', mimeType: 'text/markdown' },
          { uri: 'ui://astack/board.html', name: 'Astack Board UI', mimeType: 'text/html;profile=mcp-app' }
        ]
      }
    };
  }

  if (method === 'resources/read') {
    const uri = params.uri;
    if (uri === 'ui://astack/board.html') {
      const html = fs.readFileSync(BOARD_HTML_PATH, 'utf8');
      return {
        jsonrpc: '2.0',
        id,
        result: { contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text: html }] }
      };
    }
    if (uri === 'astack://dashboard') {
      const st = getRunStateImpl(process.cwd());
      const runs = listRunsImpl({ limit: 10 });
      const md = [
        `# Astack Dashboard`,
        `- Repo: ${st.repoRoot} (${st.branch})`,
        `- Active: ${st.active ? `${st.active.run} (${st.runMeta?.state || 'RUNNING'})` : 'none'}`,
        `- .record runs: ${st.recordFiles.length}`,
        `- Recent telemetry events: ${runs.history.length}`
      ].join('\n');
      return {
        jsonrpc: '2.0',
        id,
        result: { contents: [{ uri, mimeType: 'text/markdown', text: md }] }
      };
    }
    return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown resource URI: ${uri}` } };
  }

  if (id !== undefined) {
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }
  return null;
}

// Frame parser supporting both newline-delimited JSON and Content-Length headers.
let buffer = Buffer.alloc(0);

function processMessage(jsonStr) {
  let req;
  try {
    req = JSON.parse(jsonStr);
  } catch (err) {
    process.stderr.write(`astack-mcp parse error: ${err.message}\n`);
    return;
  }
  const resp = handleRequest(req);
  if (resp) {
    process.stdout.write(JSON.stringify(resp) + '\n');
  }
}

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length > 0) {
    const asStr = buffer.toString('utf8');
    if (asStr.startsWith('Content-Length:')) {
      const sepIdx = buffer.indexOf('\r\n\r\n');
      if (sepIdx < 0) break;
      const header = buffer.slice(0, sepIdx).toString('utf8');
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) { buffer = buffer.slice(sepIdx + 4); continue; }
      const len = Number(m[1]);
      const bodyStart = sepIdx + 4;
      if (buffer.length < bodyStart + len) break;
      const body = buffer.slice(bodyStart, bodyStart + len).toString('utf8');
      buffer = buffer.slice(bodyStart + len);
      processMessage(body);
    } else {
      const nl = buffer.indexOf('\n');
      if (nl < 0) break;
      const line = buffer.slice(0, nl).toString('utf8').trim();
      buffer = buffer.slice(nl + 1);
      if (line) processMessage(line);
    }
  }
});
