#!/usr/bin/env node
/*
 * 端到端测试选择器：决定这次跑哪些模块，再启动 Electron 执行。
 *
 *   node scripts/test-e2e.js                  默认：只跑改动涉及的模块（未提交的改动；没有则取最近一次提交）
 *   node scripts/test-e2e.js --changed=main   与指定分支 / 提交比较
 *   node scripts/test-e2e.js --only=tabs,doc-links
 *   node scripts/test-e2e.js --all            全量
 *   node scripts/test-e2e.js --list           列出所有模块
 *   node scripts/test-e2e.js --dry-run        只显示会跑哪些模块，不执行
 * 其余参数（如 --no-sandbox）原样传给 Electron。
 */
'use strict';

const { execFileSync, spawn } = require('child_process');
const path = require('path');
const MODULES = require('./e2e/modules');
const { CORE_FILES, SMOKE } = MODULES;

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (name) => {
  const a = args.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  if (!a) return undefined;
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : true;
};
const passThrough = args.filter((a) => !/^--(all|only|changed|list|dry-run)(=|$)/.test(a));
const ids = MODULES.map((m) => m.id);

if (opt('list')) {
  for (const m of MODULES) console.log(`${m.id.padEnd(14)} ${m.title}`);
  process.exit(0);
}

function git(...a) {
  try {
    return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch (_) {
    return null;
  }
}

/** 根据改动的文件挑选模块 */
function selectByChanges(base) {
  let files;
  let basis;
  if (typeof base === 'string') {
    files = [...(git('diff', '--name-only', `${base}...HEAD`) || []), ...(git('diff', '--name-only', 'HEAD') || [])];
    basis = `与 ${base} 相比的改动`;
  } else {
    files = [...(git('diff', '--name-only', 'HEAD') || []), ...(git('ls-files', '--others', '--exclude-standard') || [])];
    basis = '未提交的改动';
    if (!files.length) {
      files = git('diff', '--name-only', 'HEAD~1', 'HEAD') || [];
      basis = '最近一次提交的改动';
    }
  }
  files = [...new Set(files.map((f) => f.replace(/\\/g, '/')))];
  const picked = new Set();
  const reasons = new Map();
  const add = (id, why) => {
    picked.add(id);
    if (!reasons.has(id)) reasons.set(id, why);
  };
  let core = [];
  for (const f of files) {
    for (const m of MODULES) {
      if (m.covers.includes(f)) add(m.id, f);
      if (f === `scripts/e2e/modules/${m.id}.js`) add(m.id, f);
    }
    if (CORE_FILES.includes(f)) core.push(f);
  }
  if (core.length) for (const id of SMOKE) add(id, `公共文件 ${core[0]}（冒烟）`);
  return { files, basis, picked: ids.filter((id) => picked.has(id)), reasons, core };
}

let selected;
if (opt('all')) {
  selected = ids;
  console.log(`全量端到端测试：${ids.length} 个模块`);
} else if (opt('only')) {
  selected = String(opt('only'))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const bad = selected.filter((id) => !ids.includes(id));
  if (bad.length) {
    console.error(`未知模块：${bad.join(', ')}\n可用模块：${ids.join(', ')}`);
    process.exit(2);
  }
  console.log(`指定模块：${selected.join(', ')}`);
} else {
  const r = selectByChanges(opt('changed'));
  console.log(`按${r.basis}选择模块（${r.files.length} 个文件）`);
  if (!r.picked.length) {
    console.log('没有涉及功能代码的改动，跳过端到端测试。需要时用 --all 或 --only=模块。');
    process.exit(0);
  }
  for (const id of r.picked) console.log(`  · ${id.padEnd(14)} ← ${r.reasons.get(id)}`);
  if (r.core.length) console.log(`提示：改动了公共文件（${r.core.join('、')}），只跑了冒烟模块；如需全面回归请运行 npm run test:e2e:all`);
  selected = r.picked;
}

if (opt('dry-run')) process.exit(0);

const child = spawn(process.execPath, [path.join(__dirname, 'run-electron.js'), '--test=scripts/e2e/index.js', ...passThrough], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, MARKEASY_E2E_ONLY: selected.join(',') }
});
child.on('exit', (code, signal) => process.exit(signal ? 1 : code || 0));
