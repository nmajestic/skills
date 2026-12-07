#!/usr/bin/env node
// Automated end-to-end tests for Astack Antigravity plugin:
// code-graph.mjs, doctor-check.sh, astack-hooks.mjs, and astack-mcp.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');

function run(cmd, args, cwd, input) {
  return execFileSync(cmd, args, {
    cwd,
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe']
  });
}

function runHook(payload) {
  const out = run('node', [path.join(ROOT, 'scripts', 'astack-hooks.mjs')], ROOT, JSON.stringify(payload));
  return JSON.parse(out.trim());
}

function createTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astack-test-'));
  run('git', ['init'], dir);
  run('git', ['config', 'user.email', 'test@example.com'], dir);
  run('git', ['config', 'user.name', 'Test'], dir);
  run('git', ['branch', '-M', 'main'], dir);
  run('git', ['remote', 'add', 'origin', 'https://example.com/org/repo.git'], dir);

  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'py'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });

  fs.writeFileSync(path.join(dir, 'src', 'index.ts'), "import { foo } from './a';\nexport function start() { return foo(); }\n");
  fs.writeFileSync(path.join(dir, 'src', 'a.ts'), "import { bar } from './b';\nexport function foo() { return bar(); }\n");
  fs.writeFileSync(path.join(dir, 'src', 'b.ts'), "import { foo } from './a';\nexport function bar() { return 1; }\n");
  fs.writeFileSync(path.join(dir, 'src', 'orphan.ts'), 'export const unused = 42;\n');
  fs.writeFileSync(path.join(dir, 'tests', 'a.test.ts'), "import { foo } from '../src/a';\nconsole.log(foo());\n");
  fs.writeFileSync(path.join(dir, 'py', 'mod.py'), 'import os\ndef helper():\n    pass\n');
  fs.writeFileSync(path.join(dir, 'scripts', 'lib.sh'), 'lib_fn() { :; }\n');
  fs.writeFileSync(path.join(dir, 'scripts', 'run.sh'), 'source scripts/lib.sh\nmy_func() { lib_fn; }\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Repo rules\n');

  run('git', ['add', '.'], dir);
  run('git', ['commit', '-m', 'chore: init'], dir);
  return dir;
}

async function testGraphAndDoctor(repo) {
  const graphCli = path.join(ROOT, 'skills', 'graph', 'scripts', 'code-graph.mjs');
  const buildOut = JSON.parse(run('node', [graphCli, 'build', '--json'], repo));
  assert.equal(buildOut.action, 'build');
  assert.ok(buildOut.stats.files >= 8);
  assert.equal(buildOut.stats.testFiles, 1);
  assert.ok(buildOut.stats.cycles >= 1, 'Expected cycle a.ts <-> b.ts');

  const impact = JSON.parse(run('node', [graphCli, 'impact', 'src/b.ts', '--json'], repo));
  assert.ok(impact.directDependents.includes('src/a.ts'));
  assert.ok(impact.transitiveFiles.includes('src/index.ts'));
  assert.ok(impact.affectedTests.includes('tests/a.test.ts'));
  assert.ok(impact.affectedEntrypoints.includes('src/index.ts'));

  const pathRes = JSON.parse(run('node', [graphCli, 'path', 'src/index.ts', 'src/b.ts', '--json'], repo));
  assert.equal(pathRes.directed, true);
  assert.deepEqual(pathRes.path, ['src/index.ts', 'src/a.ts', 'src/b.ts']);

  const sym = JSON.parse(run('node', [graphCli, 'symbol', 'foo', '--json'], repo));
  assert.ok(sym.matches.some(m => m.file === 'src/a.ts' && m.name === 'foo'));

  const hubs = JSON.parse(run('node', [graphCli, 'hubs', '--json'], repo));
  assert.ok(hubs.orphans.includes('src/orphan.ts'));

  const mermaid = run('node', [graphCli, 'mermaid'], repo);
  assert.ok(mermaid.startsWith('flowchart LR'));

  const docOut = run('bash', [path.join(ROOT, 'skills', 'doctor', 'scripts', 'doctor-check.sh')], repo);
  assert.match(docOut, /PASS git repo/);
  assert.match(docOut, /DOCTOR /);
  console.log('PASS graph + doctor tests');
}

async function testMcpAndHooks(repo, pluginDataDir) {
  // 1. Pre-active hooks
  const ssEmpty = runHook({ hookEventName: 'SessionStart', cwd: repo });
  assert.deepEqual(ssEmpty, {});

  assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'read_file', args: { Path: path.join(repo, '.env') } } }).decision, 'deny');
  assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'read_file', args: { Path: path.join(repo, 'id_rsa') } } }).decision, 'deny');
  assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'read_file', args: { Path: path.join(repo, '.env.example') } } }).decision, 'allow');
  assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'read_file', args: { Path: path.join(repo, 'src/a.ts') } } }).decision, 'allow');

  // 2. MCP Server over stdio
  const proc = spawn('node', [path.join(ROOT, 'scripts', 'astack-mcp.mjs')], {
    cwd: repo,
    env: { ...process.env, PLUGIN_ROOT: ROOT, PLUGIN_DATA: pluginDataDir },
    stdio: ['pipe', 'pipe', 'pipe']
  });

  let stdoutBuf = '';
  const waiters = new Map();
  proc.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8');
    let idx;
    while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
      const line = stdoutBuf.slice(0, idx).trim();
      stdoutBuf = stdoutBuf.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && waiters.has(msg.id)) {
        const w = waiters.get(msg.id);
        waiters.delete(msg.id);
        w.resolve(msg);
      }
    }
  });

  let nextId = 1;
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    waiters.set(id, { resolve, reject });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    setTimeout(() => {
      if (waiters.has(id)) {
        waiters.delete(id);
        reject(new Error(`Timeout waiting for ${method}`));
      }
    }, 8000);
  });

  try {
    const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {} });
    assert.equal(init.result.serverInfo.name, 'astack-state');
    assert.equal(init.result.serverInfo.version, '0.4.0');
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const toolsList = await rpc('tools/list');
    assert.equal(toolsList.result.tools.length, 8);
    const boardTool = toolsList.result.tools.find(t => t.name === 'open_board');
    assert.equal(boardTool._meta.ui.resourceUri, 'ui://astack/board.html');
    assert.deepEqual(
      boardTool._meta['com.google.antigravity/ui'].entrypoints.map(e => e.title),
      ['Pipelines', 'Pipelines']
    );

    run('git', ['checkout', '-b', 'feat/demo'], repo);
    const frozenSha = run('git', ['rev-parse', '--short', 'HEAD'], repo).trim();

    const initRun = await rpc('tools/call', {
      name: 'init_run',
      arguments: { repoPath: repo, slug: 'demo', branch: 'feat/demo', scale: 'S' }
    });
    assert.equal(initRun.result.structuredContent.run, '0001-demo');

    await rpc('tools/call', {
      name: 'log_run_event',
      arguments: {
        repoPath: repo,
        stage: 'write-tests',
        status: 'DONE',
        note: '1 frozen test',
        frozenCommit: frozenSha,
        frozenFiles: 'tests/a.test.ts',
        budget: '1/1'
      }
    });

    // SessionStart hook with active run
    const ssActive = runHook({ hookEventName: 'SessionStart', cwd: repo });
    assert.match(ssActive.injectSteps[0].systemMessage.systemMessage, /0001-demo/);

    // Frozen test edit hook: deny while unapproved, allow non-frozen
    assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'edit_file', args: { Path: path.join(repo, 'tests/a.test.ts') } } }).decision, 'deny');
    assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'edit_file', args: { Path: path.join(repo, 'src/a.ts') } } }).decision, 'allow');

    // Run command guardrails
    assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'run_command', args: { CommandLine: 'git push --force origin main' } } }).decision, 'deny');
    assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'run_command', args: { CommandLine: 'git clean -fd' } } }).decision, 'deny');
    assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'run_command', args: { CommandLine: 'gh pr review 3 --approve' } } }).decision, 'deny');
    assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'run_command', args: { CommandLine: 'git push --force-with-lease origin feat/demo' } } }).decision, 'allow');
    assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'run_command', args: { CommandLine: 'gh pr comment 3 --body "ok"' } } }).decision, 'allow');

    // Direct commit on main blocked during active run
    run('git', ['checkout', 'main'], repo);
    assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "oops"' } } }).decision, 'deny');
    run('git', ['checkout', 'feat/demo'], repo);
    assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "ok"' } } }).decision, 'allow');

    // check_frozen_tests: clean -> violated -> approved
    let frozenChk = await rpc('tools/call', { name: 'check_frozen_tests', arguments: { repoPath: repo } });
    assert.equal(frozenChk.result.structuredContent.ok, true);

    fs.appendFileSync(path.join(repo, 'tests', 'a.test.ts'), '// modified\n');
    run('git', ['add', 'tests/a.test.ts'], repo);
    run('git', ['commit', '-m', 'test: modify frozen'], repo);

    frozenChk = await rpc('tools/call', { name: 'check_frozen_tests', arguments: { repoPath: repo } });
    assert.equal(frozenChk.result.structuredContent.ok, false);
    assert.deepEqual(frozenChk.result.structuredContent.violated, ['tests/a.test.ts']);

    await rpc('tools/call', {
      name: 'log_run_event',
      arguments: { repoPath: repo, stage: 'EM', status: 'APPROVE', note: 'allow test edit', addApprovedTestChange: 'tests/a.test.ts' }
    });
    frozenChk = await rpc('tools/call', { name: 'check_frozen_tests', arguments: { repoPath: repo } });
    assert.equal(frozenChk.result.structuredContent.ok, true);
    assert.equal(runHook({ hookEventName: 'PreToolUse', cwd: repo, toolCall: { name: 'edit_file', args: { Path: path.join(repo, 'tests/a.test.ts') } } }).decision, 'allow');

    // Stop hook: leftover worktree blocks stop unless continuationActive is true
    const wtPath = path.join(os.tmpdir(), `astack-wt-test-${process.pid}`);
    run('git', ['worktree', 'add', '-b', 'astack-wt/0001/T1', wtPath, 'HEAD'], repo);
    assert.equal(runHook({ hookEventName: 'Stop', cwd: repo, terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: false }).decision, 'continue');
    assert.equal(runHook({ hookEventName: 'Stop', cwd: repo, terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: true }).decision, 'allow');
    run('git', ['worktree', 'remove', '--force', wtPath], repo);
    run('git', ['branch', '-D', 'astack-wt/0001/T1'], repo);

    // Remaining MCP tools & resources
    const st = await rpc('tools/call', { name: 'get_run_state', arguments: { repoPath: repo } });
    assert.equal(st.result.structuredContent.active.run, '0001-demo');
    assert.ok(Array.isArray(st.result.structuredContent.recentCommits) && st.result.structuredContent.recentCommits.length >= 1);
    assert.ok(st.result.structuredContent.recentCommits[0].sha && st.result.structuredContent.recentCommits[0].subject);
    assert.ok(Array.isArray(st.result.structuredContent.knownRepos) && st.result.structuredContent.knownRepos.some(r => r.path === fs.realpathSync(repo) || r.path === repo));

    const runs = await rpc('tools/call', { name: 'list_runs', arguments: { repoPath: repo } });
    assert.ok(runs.result.structuredContent.history.length >= 2);
    assert.ok(fs.existsSync(path.join(pluginDataDir, 'history.jsonl')));

    const gb = await rpc('tools/call', { name: 'graph_build', arguments: { repoPath: repo } });
    assert.ok(gb.result.structuredContent.stats.files >= 8);

    const gq = await rpc('tools/call', { name: 'graph_query', arguments: { repoPath: repo, action: 'impact', target: 'src/b.ts' } });
    assert.ok(gq.result.structuredContent.directDependents.includes('src/a.ts'));

    const gh = await rpc('tools/call', { name: 'graph_query', arguments: { repoPath: repo, action: 'hubs' } });
    assert.ok(Array.isArray(gh.result.structuredContent.subgraphEdges));
    assert.ok(Array.isArray(gh.result.structuredContent.files) && gh.result.structuredContent.files.includes('src/a.ts'));

    const ob = await rpc('tools/call', { name: 'open_board', arguments: { repoPath: repo } });
    assert.ok(ob.result.structuredContent.runState.active);
    assert.ok(Array.isArray(ob.result.structuredContent.graphSummary.subgraphEdges));
    assert.ok(Array.isArray(ob.result.structuredContent.graphSummary.files) && ob.result.structuredContent.graphSummary.files.includes('src/a.ts'));

    const resList = await rpc('resources/list');
    assert.equal(resList.result.resources.length, 2);
    const boardRes = await rpc('resources/read', { uri: 'ui://astack/board.html' });
    const boardHtml = boardRes.result.contents[0].text;
    assert.match(boardHtml, /<title>Pipelines<\/title>/);
    assert.match(boardHtml, /ui\/notifications\/host-context-changed/);
    assert.match(boardHtml, /--color-background-primary/);
    assert.doesNotMatch(boardHtml, /#4f46e5|#818cf8|#0b1120/i);

    const logoPath = path.join(ROOT, 'assets', 'logo.svg');
    assert.ok(fs.existsSync(logoPath), 'assets/logo.svg must exist');
    const logoSvg = fs.readFileSync(logoPath, 'utf8');
    assert.ok(logoSvg.trimStart().startsWith('<svg'));
    assert.match(logoSvg, /viewBox="0 0 24 24"/);
    assert.match(logoSvg, /stroke-width="1\.75"/);
    assert.match(logoSvg, /@media \(prefers-color-scheme: dark\)/);
    assert.doesNotMatch(logoSvg, /<rect\b/i);
    assert.doesNotMatch(logoSvg, /#4338CA|#818CF8/i);

    const dashRes = await rpc('resources/read', { uri: 'astack://dashboard' });
    assert.match(dashRes.result.contents[0].text, /# Astack Dashboard/);

    console.log('PASS hooks + MCP server tests');
  } finally {
    proc.kill();
  }
}

const repo = createTempRepo();
const pluginData = fs.mkdtempSync(path.join(os.tmpdir(), 'astack-pdata-'));
try {
  await testGraphAndDoctor(repo);
  await testMcpAndHooks(repo, pluginData);
  console.log('PASS all plugin runtime tests');
} finally {
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(pluginData, { recursive: true, force: true });
}
