#!/usr/bin/env node
// Deterministic codebase dependency & symbol graph builder and traversal CLI.
// Works standalone as a CLI or imported as an ESM module by astack-mcp.mjs.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const PRUNE_DIRS = new Set([
  '.git', 'node_modules', '.venv', 'venv', 'target', 'dist', 'build',
  '.next', 'vendor', '__pycache__', '.record', '.astack-wt', 'obj', '.vs'
]);

const SKIP_BASENAMES = new Set([
  'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.lock',
  'poetry.lock', 'uv.lock', 'go.sum', 'Gemfile.lock', 'packages.lock.json'
]);

const CODE_EXT_LANG = new Map([
  ['.js', 'js'], ['.jsx', 'js'], ['.mjs', 'js'], ['.cjs', 'js'],
  ['.ts', 'ts'], ['.tsx', 'ts'], ['.mts', 'ts'], ['.cts', 'ts'],
  ['.cs', 'cs'],
  ['.py', 'py'],
  ['.go', 'go'],
  ['.rs', 'rs'],
  ['.sh', 'sh'], ['.bash', 'sh'],
  ['.rb', 'rb'],
  ['.java', 'java'],
  ['.c', 'c'], ['.h', 'c'], ['.cc', 'cpp'], ['.cpp', 'cpp'], ['.cxx', 'cpp'], ['.hpp', 'cpp']
]);

const RESOLVE_EXTS = [
  '', '.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs',
  '.cs', '.py', '.go', '.rs', '.sh', '.bash', '.rb', '.java',
  '.c', '.h', '.cpp', '.hpp',
  '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs',
  '/mod.rs', '/__init__.py'
];

function gitExec(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

export function resolveRepoRoot(startPath = process.cwd()) {
  const abs = path.resolve(startPath);
  const statPath = fs.existsSync(abs) && fs.statSync(abs).isFile() ? path.dirname(abs) : abs;
  const top = gitExec(statPath, ['rev-parse', '--show-toplevel']);
  return top || statPath;
}

export function resolveGraphPath(repoRoot) {
  const common = gitExec(repoRoot, ['rev-parse', '--git-common-dir']);
  if (common) {
    const commonAbs = path.isAbsolute(common) ? common : path.resolve(repoRoot, common);
    return path.join(commonAbs, 'astack', 'graph.json');
  }
  return path.join(os.tmpdir(), 'astack-graph.json');
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function isTestFile(rel) {
  const base = path.basename(rel);
  if (/(^|\/)(?:tests?|__tests__|specs?|[^/]+\.(?:tests?|specs?))\//i.test(rel)) return true;
  if (/\.(test|spec)\.[^.]+$/.test(base) || /_(test|spec)\.[^.]+$/.test(base) || /^test_[^.]+\.[^.]+$/.test(base)) return true;
  if (/(?:Tests?|Specs?)\.cs$/.test(base)) return true;
  return false;
}

function classifyRole(rel, lang) {
  if (isTestFile(rel)) return 'test';
  const base = path.basename(rel);
  if (/^(?:main|index|cli|server|app|program|startup)\.[^.]+$/i.test(base) || /(^|\/)(cmd|bin)\//.test(rel)) return 'entrypoint';
  if (lang === 'sh' || /^scripts\//.test(rel)) return 'script';
  return 'code';
}

function shouldSkipFile(rel) {
  const base = path.basename(rel);
  if (SKIP_BASENAMES.has(base)) return true;
  if (/(\.min\.js|\.min\.css|\.map|\.g\.cs|\.g\.i\.cs|\.generated\.cs|\.designer\.cs)$/i.test(base)) return true;
  const ext = path.extname(base).toLowerCase();
  return !CODE_EXT_LANG.has(ext);
}

function walkFiles(dir, repoRoot, out = []) {
  if (!fs.existsSync(dir)) return out;
  const st = fs.statSync(dir);
  if (st.isFile()) {
    const rel = toPosix(path.relative(repoRoot, dir));
    if (rel && !shouldSkipFile(rel)) out.push(rel);
    return out;
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const hasDotnetManifest = entries.some(e => e.isFile() && /\.(csproj|fsproj|vbproj|sln)$/i.test(e.name));
  for (const ent of entries) {
    if (PRUNE_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (
        ent.name === 'bin' &&
        (hasDotnetManifest || fs.existsSync(path.join(full, 'Debug')) || fs.existsSync(path.join(full, 'Release')))
      ) {
        continue;
      }
      walkFiles(full, repoRoot, out);
    } else if (ent.isFile()) {
      const rel = toPosix(path.relative(repoRoot, full));
      if (rel && !shouldSkipFile(rel)) out.push(rel);
    }
  }
  return out;
}

function parseGoModule(repoRoot) {
  const goMod = path.join(repoRoot, 'go.mod');
  if (!fs.existsSync(goMod)) return '';
  try {
    const text = fs.readFileSync(goMod, 'utf8');
    const m = text.match(/^\s*module\s+([^\s]+)/m);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

function parseFile(rel, content, goModule) {
  const ext = path.extname(rel).toLowerCase();
  const lang = CODE_EXT_LANG.get(ext) || 'unknown';
  const lines = content.split(/\r?\n/);
  const rawImports = [];
  const exports = [];

  if (lang === 'js' || lang === 'ts') {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ln = i + 1;
      for (const re of [
        /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
        /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
        /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g
      ]) {
        let m;
        while ((m = re.exec(line)) !== null) rawImports.push(m[1]);
      }
      let em;
      if ((em = line.match(/^\s*export\s+(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/))) {
        exports.push({ name: em[1], kind: 'function', line: ln });
      } else if ((em = line.match(/^\s*export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/))) {
        exports.push({ name: em[1], kind: 'class', line: ln });
      } else if ((em = line.match(/^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/))) {
        exports.push({ name: em[1], kind: 'const', line: ln });
      } else if ((em = line.match(/^\s*export\s+(interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/))) {
        exports.push({ name: em[2], kind: em[1], line: ln });
      }
    }
  } else if (lang === 'py') {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ln = i + 1;
      let m;
      if ((m = line.match(/^\s*from\s+(\.+[A-Za-z0-9_.]*|[A-Za-z0-9_.]+)\s+import\s+/))) {
        rawImports.push(m[1]);
      } else if ((m = line.match(/^\s*import\s+([A-Za-z0-9_.,\s]+)/))) {
        for (const part of m[1].split(',')) {
          const mod = part.trim().split(/\s+as\s+/)[0].trim();
          if (mod) rawImports.push(mod);
        }
      }
      if ((m = line.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)/))) {
        exports.push({ name: m[1], kind: 'function', line: ln });
      } else if ((m = line.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/))) {
        exports.push({ name: m[1], kind: 'class', line: ln });
      }
    }
  } else if (lang === 'go') {
    let inImportBlock = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ln = i + 1;
      if (/^\s*import\s*\(/.test(line)) {
        inImportBlock = true;
        continue;
      }
      if (inImportBlock) {
        if (/^\s*\)/.test(line)) {
          inImportBlock = false;
          continue;
        }
        const m = line.match(/^\s*(?:[A-Za-z_.][A-Za-z0-9_]*\s+)?["']([^"']+)["']/);
        if (m) rawImports.push(goModule && m[1].startsWith(goModule + '/') ? '@gomod/' + m[1].slice(goModule.length + 1) : m[1]);
      } else {
        const m = line.match(/^\s*import\s+(?:[A-Za-z_.][A-Za-z0-9_]*\s+)?["']([^"']+)["']/);
        if (m) rawImports.push(goModule && m[1].startsWith(goModule + '/') ? '@gomod/' + m[1].slice(goModule.length + 1) : m[1]);
      }
      let em;
      if ((em = line.match(/^func\s+(?:\([^)]*\)\s+)?([A-Z][A-Za-z0-9_]*)\s*\(/))) {
        exports.push({ name: em[1], kind: 'func', line: ln });
      } else if ((em = line.match(/^type\s+([A-Z][A-Za-z0-9_]*)\b/))) {
        exports.push({ name: em[1], kind: 'type', line: ln });
      }
    }
  } else if (lang === 'rs') {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ln = i + 1;
      let m;
      if ((m = line.match(/^\s*(?:pub\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/))) {
        rawImports.push('@rsmod/' + m[1]);
      } else if ((m = line.match(/^\s*use\s+(crate|super)::([A-Za-z0-9_:]+)/))) {
        rawImports.push(`@rs${m[1]}/` + m[2].replace(/::/g, '/'));
      }
      if ((m = line.match(/^\s*pub\s+(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/))) {
        exports.push({ name: m[1], kind: 'fn', line: ln });
      } else if ((m = line.match(/^\s*pub\s+(struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)/))) {
        exports.push({ name: m[2], kind: m[1], line: ln });
      }
    }
  } else if (lang === 'sh') {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ln = i + 1;
      let m;
      if ((m = line.match(/^\s*(?:source|\.)\s+["']?([^\s"';]+)["']?/))) {
        rawImports.push(m[1]);
      } else if ((m = line.match(/\bbash\s+["']?([^\s"';]+\.sh)["']?/))) {
        rawImports.push(m[1]);
      }
      if ((m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(\)\s*\{?/)) ||
          (m = line.match(/^\s*function\s+([A-Za-z_][A-Za-z0-9_]*)\b/))) {
        exports.push({ name: m[1], kind: 'function', line: ln });
      }
    }
  } else if (lang === 'rb') {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ln = i + 1;
      let m;
      if ((m = line.match(/^\s*require_relative\s+['"]([^'"]+)['"]/))) rawImports.push('./' + m[1]);
      if ((m = line.match(/^\s*(class|module)\s+([A-Za-z_][A-Za-z0-9_:]*)/))) {
        exports.push({ name: m[2], kind: m[1], line: ln });
      } else if ((m = line.match(/^\s*def\s+([A-Za-z_][A-Za-z0-9_!?]*)/))) {
        exports.push({ name: m[1], kind: 'def', line: ln });
      }
    }
  } else if (lang === 'java') {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ln = i + 1;
      let m;
      if ((m = line.match(/^\s*import\s+([A-Za-z0-9_.]+)\s*;/))) rawImports.push(m[1].replace(/\./g, '/') + '.java');
      if ((m = line.match(/^\s*public\s+(?:abstract\s+|final\s+)?(class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)/))) {
        exports.push({ name: m[2], kind: m[1], line: ln });
      }
    }
  } else if (lang === 'c' || lang === 'cpp') {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const m = line.match(/^\s*#include\s+"([^"]+)"/);
      if (m) rawImports.push(m[1].startsWith('.') ? m[1] : './' + m[1]);
    }
  } else if (lang === 'cs') {
    const strippedText = stripCsCommentsAndStrings(content);
    const csLines = strippedText.split(/\r?\n/);
    const namespaces = [];
    const usings = [];
    const typeNames = [];
    const exportSeen = new Set();
    let currentNs = '';

    const CS_SKIP_NAMES = new Set([
      'if', 'for', 'foreach', 'while', 'switch', 'catch', 'lock', 'using',
      'return', 'new', 'nameof', 'typeof', 'sizeof', 'default', 'when',
      'where', 'get', 'set', 'init', 'add', 'remove', 'throw'
    ]);

    for (let i = 0; i < csLines.length; i++) {
      const line = csLines[i];
      const ln = i + 1;
      let m;

      if ((m = line.match(/^\s*namespace\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;/)) ||
          (m = line.match(/^\s*namespace\s+([A-Za-z_][A-Za-z0-9_.]*)(?:\s*\{|\s*$)/))) {
        currentNs = m[1];
        if (!namespaces.includes(currentNs)) namespaces.push(currentNs);
        continue;
      }

      if ((m = line.match(/^\s*(?:(global)\s+)?using\s+(?:(static)\s+)?(?:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*)?([A-Za-z_][A-Za-z0-9_.]*)\s*;/))) {
        const alias = m[3] || '';
        if (alias !== 'var') {
          usings.push({
            target: m[4],
            isStatic: Boolean(m[2]),
            isGlobal: Boolean(m[1]),
            alias
          });
        }
        continue;
      }

      if ((m = line.match(/^\s*(?:(?:public|internal|protected|private|static|abstract|sealed|partial|readonly|ref|new|file|unsafe)\s+)*(record\s+class|record\s+struct|class|interface|struct|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)\b/))) {
        const kind = m[1].replace(/\s+/g, ' ');
        const name = m[2];
        const key = `${name}:${ln}`;
        if (!exportSeen.has(key)) {
          exportSeen.add(key);
          exports.push({ name, kind, line: ln });
        }
        typeNames.push({ name, namespace: currentNs });
        continue;
      }

      if ((m = line.match(/^\s*(?:(?:public|internal|protected|private|new|unsafe|file)\s+)*delegate\s+[A-Za-z_][A-Za-z0-9_<>,.?\[\]\s]*?\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]+>)?\s*\(/))) {
        const name = m[1];
        const key = `${name}:${ln}`;
        if (!exportSeen.has(key)) {
          exportSeen.add(key);
          exports.push({ name, kind: 'delegate', line: ln });
        }
        typeNames.push({ name, namespace: currentNs });
        continue;
      }

      if ((m = line.match(/^\s*(?:(?:public|internal)\s+(?:(?:static|virtual|override|abstract|sealed|async|extern|unsafe|new|partial|readonly)\s+)*)(?:[A-Za-z_][A-Za-z0-9_<>,.?\[\]\s]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]+>)?\s*\(/))) {
        const name = m[1];
        if (!CS_SKIP_NAMES.has(name)) {
          const key = `${name}:${ln}`;
          if (!exportSeen.has(key)) {
            exportSeen.add(key);
            exports.push({ name, kind: 'method', line: ln });
          }
        }
      }
    }

    if (namespaces.length === 0) namespaces.push('');
    return {
      lang,
      loc: lines.length,
      rawImports,
      exports,
      csMeta: { namespaces, usings, typeNames, strippedText }
    };
  }

  return { lang, loc: lines.length, rawImports, exports };
}

function stripCsCommentsAndStrings(src) {
  const n = src.length;
  const out = [];
  let i = 0;

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out.push(src[i] === '\n' ? '\n' : src[i] === '\r' ? '\r' : ' ');
        i++;
      }
      if (i < n) {
        out.push(' ', ' ');
        i += 2;
      }
      continue;
    }

    // Line comment // ...
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out.push(src[i] === '\r' ? '\r' : ' ');
        i++;
      }
      continue;
    }

    // Raw string literals """ ... """ (possibly prefixed with $ or $$)
    if (ch === '"' && next === '"' && src[i + 2] === '"') {
      let qLen = 0;
      while (i + qLen < n && src[i + qLen] === '"') qLen++;
      for (let k = 0; k < qLen; k++) out.push(' ');
      i += qLen;
      while (i < n) {
        if (src[i] === '"') {
          let closeLen = 0;
          while (i + closeLen < n && src[i + closeLen] === '"') closeLen++;
          for (let k = 0; k < closeLen; k++) out.push(' ');
          i += closeLen;
          if (closeLen >= qLen) break;
        } else {
          out.push(src[i] === '\n' ? '\n' : src[i] === '\r' ? '\r' : ' ');
          i++;
        }
      }
      continue;
    }

    // Verbatim strings @"..." or $@"..." or @$"..."
    const isVerb1 = ch === '@' && next === '"';
    const isVerb2 = ch === '$' && next === '@' && src[i + 2] === '"';
    const isVerb3 = ch === '@' && next === '$' && src[i + 2] === '"';
    if (isVerb1 || isVerb2 || isVerb3) {
      const prefixLen = isVerb1 ? 2 : 3;
      for (let k = 0; k < prefixLen; k++) out.push(' ');
      i += prefixLen;
      while (i < n) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            out.push(' ', ' ');
            i += 2;
          } else {
            out.push(' ');
            i++;
            break;
          }
        } else {
          out.push(src[i] === '\n' ? '\n' : src[i] === '\r' ? '\r' : ' ');
          i++;
        }
      }
      continue;
    }

    // Regular or interpolated single-line string "..." or $"..."
    if (ch === '"' || (ch === '$' && next === '"')) {
      if (ch === '$') {
        out.push(' ', ' ');
        i += 2;
      } else {
        out.push(' ');
        i++;
      }
      while (i < n && src[i] !== '\n') {
        if (src[i] === '\\' && i + 1 < n && src[i + 1] !== '\n') {
          out.push(' ', ' ');
          i += 2;
        } else if (src[i] === '"') {
          out.push(' ');
          i++;
          break;
        } else {
          out.push(src[i] === '\r' ? '\r' : ' ');
          i++;
        }
      }
      continue;
    }

    // Char literal '...'
    if (ch === '\'') {
      out.push(' ');
      i++;
      while (i < n && src[i] !== '\n') {
        if (src[i] === '\\' && i + 1 < n && src[i + 1] !== '\n') {
          out.push(' ', ' ');
          i += 2;
        } else if (src[i] === '\'') {
          out.push(' ');
          i++;
          break;
        } else {
          out.push(src[i] === '\r' ? '\r' : ' ');
          i++;
        }
      }
      continue;
    }

    out.push(ch);
    i++;
  }

  return out.join('');
}

function resolveImportTarget(fromFile, spec, lang, fileSet, allFiles) {
  const fromDir = path.posix.dirname(fromFile);
  const tryCandidates = (basePosix) => {
    const clean = path.posix.normalize(basePosix);
    if (clean.startsWith('..')) return null;
    for (const ext of RESOLVE_EXTS) {
      const cand = ext.startsWith('/') ? clean + ext : (clean.endsWith(ext) ? clean : clean + ext);
      if (fileSet.has(cand) && cand !== fromFile) return cand;
    }
    // Strip .js -> .ts ESM TypeScript convention
    if (clean.endsWith('.js') || clean.endsWith('.mjs')) {
      const stem = clean.replace(/\.(m?js)$/, '');
      for (const tsExt of ['.ts', '.tsx', '.mts']) {
        if (fileSet.has(stem + tsExt) && stem + tsExt !== fromFile) return stem + tsExt;
      }
    }
    return null;
  };

  if (spec.startsWith('./') || spec.startsWith('../')) {
    return tryCandidates(path.posix.join(fromDir === '.' ? '' : fromDir, spec));
  }
  if (lang === 'py') {
    if (spec.startsWith('.')) {
      const dotMatch = spec.match(/^(\.+)(.*)$/);
      const ups = dotMatch[1].length - 1;
      let dir = fromDir === '.' ? '' : fromDir;
      for (let i = 0; i < ups; i++) dir = path.posix.dirname(dir);
      const rest = dotMatch[2].replace(/\./g, '/');
      return tryCandidates(rest ? path.posix.join(dir === '.' ? '' : dir, rest) : dir);
    }
    return tryCandidates(spec.replace(/\./g, '/'));
  }
  if (spec.startsWith('@gomod/')) {
    const pkgDir = spec.slice('@gomod/'.length);
    const goMatches = allFiles.filter(f => f.endsWith('.go') && path.posix.dirname(f) === pkgDir);
    return goMatches[0] || null;
  }
  if (spec.startsWith('@rsmod/')) {
    const name = spec.slice('@rsmod/'.length);
    return tryCandidates(path.posix.join(fromDir === '.' ? '' : fromDir, name));
  }
  if (spec.startsWith('@rscreate/') || spec.startsWith('@rscrate/')) {
    const p = spec.replace(/^@rscrate\//, '');
    return tryCandidates('src/' + p) || tryCandidates(p);
  }
  if (spec.startsWith('@rssuper/')) {
    const p = spec.slice('@rssuper/'.length);
    return tryCandidates(path.posix.join(path.posix.dirname(fromDir), p));
  }
  if (lang === 'sh') {
    const cleaned = spec.replace(/^\$\{?[A-Za-z0-9_]+\}?\//, '').replace(/^\.\//, '');
    if (fileSet.has(cleaned)) return cleaned;
    const match = allFiles.find(f => f === cleaned || f.endsWith('/' + cleaned));
    return match || null;
  }
  if (lang === 'java') {
    const match = allFiles.find(f => f === spec || f.endsWith('/' + spec));
    return match || null;
  }
  return null;
}

function findCycles(nodes) {
  const indexMap = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  let idx = 0;
  const sccs = [];

  function strongConnect(v) {
    indexMap.set(v, idx);
    lowlink.set(v, idx);
    idx++;
    stack.push(v);
    onStack.add(v);

    for (const w of nodes[v].imports) {
      if (!nodes[w]) continue;
      if (!indexMap.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indexMap.get(w)));
      }
    }

    if (lowlink.get(v) === indexMap.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 || (comp.length === 1 && nodes[v].imports.includes(v))) {
        sccs.push(comp.sort());
      }
    }
  }

  for (const k of Object.keys(nodes).sort()) {
    if (!indexMap.has(k)) strongConnect(k);
  }
  return sccs;
}

export function buildGraph(repoInput = process.cwd(), targetSubpath = '.') {
  const repoRoot = resolveRepoRoot(repoInput);
  const scanRoot = path.resolve(repoRoot, targetSubpath);
  const files = walkFiles(scanRoot, repoRoot).sort();
  const fileSet = new Set(files);
  const goModule = parseGoModule(repoRoot);

  const nodes = {};
  const parsedMap = new Map();

  for (const rel of files) {
    let content = '';
    try {
      content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    } catch {
      continue;
    }
    const parsed = parseFile(rel, content, goModule);
    parsedMap.set(rel, parsed);
    nodes[rel] = {
      path: rel,
      lang: parsed.lang,
      role: classifyRole(rel, parsed.lang),
      loc: parsed.loc,
      exports: parsed.exports,
      imports: [],
      importedBy: [],
      tests: [],
      externalDeps: []
    };
  }

  const edges = [];
  const edgeSeen = new Set();

  // Build C# symbol/namespace/global-using index across parsed .cs files
  const csTypeMap = new Map();
  const csNamespaces = new Set();
  const csGlobalUsings = new Set();
  const csGlobalDirectives = [];

  for (const rel of files) {
    const parsed = parsedMap.get(rel);
    if (!parsed || parsed.lang !== 'cs' || !parsed.csMeta) continue;
    for (const ns of parsed.csMeta.namespaces) {
      if (!ns) continue;
      const parts = ns.split('.');
      let cur = '';
      for (const p of parts) {
        cur = cur ? `${cur}.${p}` : p;
        csNamespaces.add(cur);
      }
    }
    for (const t of parsed.csMeta.typeNames) {
      if (!t.name || t.name.length < 2) continue;
      if (!csTypeMap.has(t.name)) csTypeMap.set(t.name, []);
      csTypeMap.get(t.name).push({ file: rel, namespace: t.namespace });
    }
    for (const u of parsed.csMeta.usings) {
      if (!u.isGlobal) continue;
      if (u.isStatic || u.alias) csGlobalDirectives.push(u);
      else csGlobalUsings.add(u.target);
    }
  }

  const addInternalEdge = (fromFile, toFile) => {
    const fromNode = nodes[fromFile];
    const toNode = nodes[toFile];
    if (!fromNode || !toNode || fromFile === toFile) return;
    if (!fromNode.imports.includes(toFile)) fromNode.imports.push(toFile);
    if (!toNode.importedBy.includes(fromFile)) toNode.importedBy.push(fromFile);
    const ek = `${fromFile}->${toFile}:import`;
    if (!edgeSeen.has(ek)) {
      edgeSeen.add(ek);
      edges.push({ from: fromFile, to: toFile, type: 'import' });
    }
  };

  for (const rel of files) {
    const node = nodes[rel];
    const parsed = parsedMap.get(rel);
    if (!node || !parsed) continue;

    if (parsed.lang === 'cs' && parsed.csMeta) {
      const { namespaces, usings, strippedText } = parsed.csMeta;
      const visibleNamespaces = new Set(['', ...csGlobalUsings]);
      for (const ns of namespaces) {
        if (!ns) continue;
        const parts = ns.split('.');
        let cur = '';
        for (const p of parts) {
          cur = cur ? `${cur}.${p}` : p;
          visibleNamespaces.add(cur);
        }
      }
      for (const u of usings) {
        if (!u.isStatic && !u.alias) visibleNamespaces.add(u.target);
      }

      const resolvedDirectives = new Set();
      for (const u of [...usings, ...csGlobalDirectives]) {
        if (!u.isStatic && !u.alias) continue;
        const lastSeg = u.target.split('.').pop();
        if (!lastSeg || lastSeg.length < 2) continue;
        const cands = csTypeMap.get(lastSeg) || [];
        for (const c of cands) {
          const fq = c.namespace ? `${c.namespace}.${lastSeg}` : lastSeg;
          if (fq === u.target || (!u.target.includes('.') && c.namespace === '')) {
            resolvedDirectives.add(u.target);
            if (c.file !== rel) addInternalEdge(rel, c.file);
          }
        }
      }

      const tokens = new Set(strippedText.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) || []);
      for (const tok of tokens) {
        if (tok.length < 2 || !csTypeMap.has(tok)) continue;
        for (const cand of csTypeMap.get(tok)) {
          if (cand.file === rel) continue;
          if (
            cand.namespace === '' ||
            visibleNamespaces.has(cand.namespace) ||
            strippedText.includes(`${cand.namespace}.${tok}`)
          ) {
            addInternalEdge(rel, cand.file);
          }
        }
      }

      for (const u of usings) {
        if (resolvedDirectives.has(u.target) || csNamespaces.has(u.target)) continue;
        const rootPkg = u.target.split('.')[0];
        if (rootPkg && !node.externalDeps.includes(rootPkg)) {
          node.externalDeps.push(rootPkg);
        }
      }
      continue;
    }

    for (const raw of parsed.rawImports) {
      const resolved = resolveImportTarget(rel, raw, parsed.lang, fileSet, files);
      if (resolved && nodes[resolved]) {
        addInternalEdge(rel, resolved);
      } else {
        const pkg = raw.startsWith('@') && !raw.startsWith('@gomod/') && !raw.startsWith('@rs')
          ? raw.split('/').slice(0, 2).join('/')
          : raw.split('/')[0];
        if (pkg && !pkg.startsWith('.') && !pkg.startsWith('@') && !node.externalDeps.includes(pkg)) {
          node.externalDeps.push(pkg);
        }
      }
    }
  }

  // Link test files to tested source files (via imports or stem matching)
  const genericStems = new Set(['index', 'main', 'app', 'test', 'tests', 'helper', 'utils', 'setup']);
  for (const rel of files) {
    const node = nodes[rel];
    if (!node || node.role !== 'test') continue;
    for (const imp of node.imports) {
      if (nodes[imp] && nodes[imp].role !== 'test' && !nodes[imp].tests.includes(rel)) {
        nodes[imp].tests.push(rel);
        edges.push({ from: rel, to: imp, type: 'test' });
      }
    }
    const baseName = path.posix.basename(rel);
    const stem = /\.cs$/i.test(baseName)
      ? baseName.replace(/\.cs$/i, '').replace(/(?:Tests?|Specs?)$/, '')
      : baseName.replace(/\.[^.]+$/, '').replace(/(?:^test_|_test$|\.test$|\.spec$|_spec$)/, '');
    if (stem.length > 1 && !genericStems.has(stem)) {
      for (const cf of files) {
        if (nodes[cf].role === 'test') continue;
        const cStem = path.posix.basename(cf).replace(/\.[^.]+$/, '');
        if (cStem === stem && !nodes[cf].tests.includes(rel)) {
          nodes[cf].tests.push(rel);
          edges.push({ from: rel, to: cf, type: 'test' });
        }
      }
    }
  }

  for (const n of Object.values(nodes)) {
    n.imports.sort();
    n.importedBy.sort();
    n.tests.sort();
    n.externalDeps.sort();
  }

  const cycles = findCycles(nodes);
  const symbolCount = Object.values(nodes).reduce((acc, n) => acc + n.exports.length, 0);
  const codeFiles = Object.values(nodes).filter(n => n.role !== 'test').length;
  const testFiles = Object.values(nodes).filter(n => n.role === 'test').length;
  const commit = gitExec(repoRoot, ['rev-parse', '--short', 'HEAD']) || 'uncommitted';

  const graph = {
    version: 1,
    builtAt: new Date().toISOString(),
    commit,
    root: repoRoot,
    stats: {
      files: Object.keys(nodes).length,
      codeFiles,
      testFiles,
      edges: edges.length,
      symbols: symbolCount,
      cycles: cycles.length
    },
    cycles,
    nodes,
    edges
  };

  const graphPath = resolveGraphPath(repoRoot);
  fs.mkdirSync(path.dirname(graphPath), { recursive: true });
  fs.writeFileSync(graphPath, JSON.stringify(graph, null, 2));
  return { graph, graphPath };
}

export function loadOrBuildGraph(repoInput = process.cwd(), forceBuild = false) {
  const repoRoot = resolveRepoRoot(repoInput);
  const graphPath = resolveGraphPath(repoRoot);
  if (!forceBuild && fs.existsSync(graphPath)) {
    try {
      const graph = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
      if (graph && graph.version === 1 && graph.nodes) return { graph, graphPath };
    } catch {
      // Fall through to rebuild
    }
  }
  return buildGraph(repoRoot, '.');
}

function resolveNodeKey(graph, query) {
  const norm = query.replace(/^\.\//, '').replace(/\\/g, '/');
  if (graph.nodes[norm]) return norm;
  const suffixMatches = Object.keys(graph.nodes).filter(k => k.endsWith('/' + norm) || k === norm);
  if (suffixMatches.length === 1) return suffixMatches[0];
  return null;
}

function bfsWalk(graph, starts, dir, maxDepth) {
  const visited = new Set(starts);
  const layers = [];
  let frontier = [...starts];
  for (let d = 1; d <= maxDepth && frontier.length > 0; d++) {
    const next = [];
    for (const cur of frontier) {
      const n = graph.nodes[cur];
      if (!n) continue;
      const adj = dir === 'out' ? n.imports : dir === 'in' ? n.importedBy : [...n.imports, ...n.importedBy];
      for (const nb of adj) {
        if (!visited.has(nb) && graph.nodes[nb]) {
          visited.add(nb);
          next.push(nb);
        }
      }
    }
    if (next.length > 0) layers.push({ depth: d, files: next.sort() });
    frontier = next;
  }
  return layers;
}

export function queryGraph(repoInput = process.cwd(), opts = {}) {
  const action = opts.action || 'summary';
  if (action === 'build') {
    const { graph, graphPath } = buildGraph(repoInput, opts.path || '.');
    return { action: 'build', graphPath, stats: graph.stats, summary: computeHubs(graph, opts.top || 10) };
  }

  const { graph, graphPath } = loadOrBuildGraph(repoInput, false);

  if (action === 'summary' || action === 'hubs') {
    return { action, graphPath, stats: graph.stats, ...computeHubs(graph, opts.top || 15) };
  }

  if (action === 'neighbors') {
    const key = resolveNodeKey(graph, opts.target || '');
    if (!key) return { error: `File not found in graph: ${opts.target || '(empty)'}`, graphPath };
    const depth = Math.min(Math.max(Number(opts.depth) || 1, 1), 3);
    const dir = opts.dir || 'both';
    const out = dir === 'in' ? [] : bfsWalk(graph, [key], 'out', depth);
    const inc = dir === 'out' ? [] : bfsWalk(graph, [key], 'in', depth);
    return {
      action: 'neighbors',
      file: key,
      node: graph.nodes[key],
      outgoing: out,
      incoming: inc
    };
  }

  if (action === 'impact') {
    const rawTargets = Array.isArray(opts.target) ? opts.target : String(opts.target || '').split(',').map(s => s.trim()).filter(Boolean);
    const targets = rawTargets.map(t => resolveNodeKey(graph, t)).filter(Boolean);
    if (targets.length === 0) return { error: `No matching target files in graph: ${rawTargets.join(', ')}`, graphPath };
    const layers = bfsWalk(graph, targets, 'in', 20);
    const directSet = new Set(layers[0]?.files || []);
    const allTransitive = new Set(targets);
    for (const l of layers) for (const f of l.files) allTransitive.add(f);
    const affectedTests = new Set();
    const affectedEntrypoints = new Set();
    for (const f of allTransitive) {
      const n = graph.nodes[f];
      if (!n) continue;
      if (n.role === 'test') affectedTests.add(f);
      if (n.role === 'entrypoint') affectedEntrypoints.add(f);
      for (const tf of n.tests) affectedTests.add(tf);
    }
    return {
      action: 'impact',
      targets,
      directDependents: [...directSet].sort(),
      transitiveFiles: [...allTransitive].filter(f => !targets.includes(f)).sort(),
      affectedTests: [...affectedTests].sort(),
      affectedEntrypoints: [...affectedEntrypoints].sort()
    };
  }

  if (action === 'path') {
    const from = resolveNodeKey(graph, opts.target || '');
    const to = resolveNodeKey(graph, opts.to || '');
    if (!from || !to) return { error: `Source or target not found in graph (${opts.target} -> ${opts.to})` };
    const findShortest = (undirected) => {
      const q = [[from]];
      const seen = new Set([from]);
      while (q.length > 0) {
        const curPath = q.shift();
        const tail = curPath[curPath.length - 1];
        if (tail === to) return curPath;
        const n = graph.nodes[tail];
        if (!n) continue;
        const nexts = undirected ? [...n.imports, ...n.importedBy] : n.imports;
        for (const nb of nexts) {
          if (!seen.has(nb) && graph.nodes[nb]) {
            seen.add(nb);
            q.push([...curPath, nb]);
          }
        }
      }
      return null;
    };
    const directed = findShortest(false);
    if (directed) return { action: 'path', from, to, directed: true, path: directed };
    const undirected = findShortest(true);
    return { action: 'path', from, to, directed: false, path: undirected || [] };
  }

  if (action === 'symbol') {
    const q = String(opts.target || '').trim();
    if (!q) return { error: 'Symbol query is empty' };
    const ql = q.toLowerCase();
    const matches = [];
    for (const [file, node] of Object.entries(graph.nodes)) {
      for (const exp of node.exports) {
        if (exp.name.toLowerCase().includes(ql)) {
          matches.push({
            file,
            line: exp.line,
            kind: exp.kind,
            name: exp.name,
            exact: exp.name === q,
            usedBy: node.importedBy
          });
        }
      }
    }
    matches.sort((a, b) => Number(b.exact) - Number(a.exact) || a.file.localeCompare(b.file));
    return { action: 'symbol', query: q, matches: matches.slice(0, 40) };
  }

  if (action === 'mermaid') {
    let subset = new Set(Object.keys(graph.nodes));
    if (opts.target) {
      const k = resolveNodeKey(graph, opts.target);
      if (k) {
        const layers = bfsWalk(graph, [k], 'both', Math.min(Number(opts.depth) || 2, 3));
        subset = new Set([k]);
        for (const l of layers) for (const f of l.files) subset.add(f);
      } else {
        const prefix = opts.target.replace(/\/$/, '') + '/';
        subset = new Set(Object.keys(graph.nodes).filter(f => f === opts.target || f.startsWith(prefix)));
      }
    }
    const idFor = (p) => 'n_' + p.replace(/[^A-Za-z0-9_]/g, '_');
    const lines = ['flowchart LR'];
    let count = 0;
    for (const e of graph.edges) {
      if (e.type !== 'import') continue;
      if (!subset.has(e.from) || !subset.has(e.to)) continue;
      lines.push(`  ${idFor(e.from)}["${e.from}"] --> ${idFor(e.to)}["${e.to}"]`);
      count++;
      if (count >= 40) break;
    }
    if (count === 0) lines.push('  empty["No edges matched filter"]');
    return { action: 'mermaid', edgeCount: count, mermaid: lines.join('\n') };
  }

  return { error: `Unknown graph action: ${action}` };
}

function computeHubs(graph, topN = 15) {
  const arr = Object.values(graph.nodes);
  const fanIn = [...arr].sort((a, b) => b.importedBy.length - a.importedBy.length || a.path.localeCompare(b.path))
    .filter(n => n.importedBy.length > 0).slice(0, topN)
    .map(n => ({ path: n.path, importedBy: n.importedBy.length, imports: n.imports.length, role: n.role }));
  const fanOut = [...arr].sort((a, b) => b.imports.length - a.imports.length || a.path.localeCompare(b.path))
    .filter(n => n.imports.length > 0).slice(0, topN)
    .map(n => ({ path: n.path, imports: n.imports.length, importedBy: n.importedBy.length, role: n.role }));
  const entrypoints = arr.filter(n => n.role === 'entrypoint').map(n => n.path).sort();
  const orphans = arr.filter(n => n.role === 'code' && n.importedBy.length === 0 && n.imports.length === 0)
    .map(n => n.path).sort().slice(0, 20);
  return { fanIn, fanOut, entrypoints, cycles: graph.cycles || [], orphans };
}

function formatText(res) {
  if (res.error) return `ERROR: ${res.error}`;
  if (res.action === 'build' || res.action === 'summary' || res.action === 'hubs') {
    const s = res.stats || {};
    const out = [
      `GRAPH files=${s.files} (code=${s.codeFiles} tests=${s.testFiles}) edges=${s.edges} symbols=${s.symbols} cycles=${s.cycles}`,
      `GRAPH_FILE=${res.graphPath}`
    ];
    const h = res.summary || res;
    if (h.fanIn?.length) {
      out.push('TOP_FAN_IN:');
      for (const f of h.fanIn.slice(0, 10)) out.push(`  ${f.importedBy}<- ${f.path}`);
    }
    if (h.fanOut?.length) {
      out.push('TOP_FAN_OUT:');
      for (const f of h.fanOut.slice(0, 10)) out.push(`  ${f.imports}-> ${f.path}`);
    }
    if (h.entrypoints?.length) out.push(`ENTRYPOINTS: ${h.entrypoints.slice(0, 10).join(', ')}`);
    if (h.cycles?.length) {
      out.push('CYCLES:');
      for (const c of h.cycles.slice(0, 10)) out.push(`  ${c.join(' <-> ')}`);
    }
    if (h.orphans?.length) out.push(`ORPHANS (${h.orphans.length}): ${h.orphans.slice(0, 10).join(', ')}`);
    return out.join('\n');
  }
  if (res.action === 'neighbors') {
    const out = [`FILE=${res.file} (${res.node.lang}, ${res.node.role}, ${res.node.loc} lines)`];
    if (res.node.tests?.length) out.push(`TESTS: ${res.node.tests.join(', ')}`);
    if (res.node.externalDeps?.length) out.push(`EXTERNAL_DEPS: ${res.node.externalDeps.join(', ')}`);
    for (const l of res.outgoing || []) out.push(`OUT depth=${l.depth}: ${l.files.join(', ')}`);
    for (const l of res.incoming || []) out.push(`IN depth=${l.depth}: ${l.files.join(', ')}`);
    return out.join('\n');
  }
  if (res.action === 'impact') {
    return [
      `TARGETS: ${res.targets.join(', ')}`,
      `DIRECT_DEPENDENTS (${res.directDependents.length}): ${res.directDependents.join(', ') || 'none'}`,
      `TRANSITIVE_FILES (${res.transitiveFiles.length}): ${res.transitiveFiles.slice(0, 30).join(', ') || 'none'}`,
      `AFFECTED_TESTS (${res.affectedTests.length}): ${res.affectedTests.join(', ') || 'none'}`,
      `AFFECTED_ENTRYPOINTS (${res.affectedEntrypoints.length}): ${res.affectedEntrypoints.join(', ') || 'none'}`
    ].join('\n');
  }
  if (res.action === 'path') {
    if (!res.path.length) return `NO_PATH: ${res.from} -> ${res.to}`;
    return `${res.directed ? 'DIRECTED_PATH' : 'UNDIRECTED_PATH'}: ${res.path.join(' -> ')}`;
  }
  if (res.action === 'symbol') {
    if (!res.matches.length) return `NO_SYMBOL_MATCH: ${res.query}`;
    return res.matches.map(m => `${m.file}:${m.line} ${m.kind} ${m.name} (importedBy=${m.usedBy.length})`).join('\n');
  }
  if (res.action === 'mermaid') return res.mermaid;
  return JSON.stringify(res, null, 2);
}

function runCli() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    console.log([
      'Usage: code-graph.mjs <build|neighbors|impact|path|symbol|hubs|mermaid> [target] [options]',
      '  build [--path <dir>] [--json]',
      '  neighbors <file> [--depth 1..3] [--dir in|out|both] [--json]',
      '  impact <file1,file2...> [--json]',
      '  path <from> <to> [--json]',
      '  symbol <name> [--json]',
      '  hubs [--top 15] [--json]',
      '  mermaid [--root <file|dir>] [--depth 2]'
    ].join('\n'));
    process.exit(0);
  }

  const action = args[0];
  let jsonOut = false;
  const positional = [];
  const flags = {};

  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') jsonOut = true;
    else if (a.startsWith('--')) { flags[a.slice(2)] = args[++i] || ''; }
    else positional.push(a);
  }

  const opts = {
    action,
    path: flags.path || '.',
    target: action === 'mermaid' ? (flags.root || positional[0] || '') : (positional[0] || ''),
    to: positional[1] || '',
    depth: flags.depth,
    dir: flags.dir,
    top: flags.top ? Number(flags.top) : undefined
  };

  if (action === 'impact' && positional.length > 1) opts.target = positional;

  const res = queryGraph(process.cwd(), opts);
  if (jsonOut) console.log(JSON.stringify(res, null, 2));
  else console.log(formatText(res));
  if (res.error) process.exit(1);
}

const isEntry = process.argv[1] &&
  import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
if (isEntry) runCli();
