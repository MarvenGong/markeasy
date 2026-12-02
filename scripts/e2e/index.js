/*
 * 端到端测试入口（在 Electron 主进程中运行，不随应用打包）。
 * 通常不直接调用，请用：
 *   npm run test:e2e                     只跑改动涉及的模块
 *   npm run test:e2e -- --only=tabs      指定模块
 *   npm run test:e2e:all                 全量
 * 环境变量 MARKEASY_E2E_ONLY=tabs,doc-links 指定要跑的模块（逗号分隔），为空时全量。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { clipboard, nativeImage, ClipboardItem } = require('electron');
const MODULES = require('./modules');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Electron 45 起 clipboard 为异步 Web 风格 API */
async function writeClip({ text, html, image } = {}) {
  const rec = {};
  if (text !== undefined) rec['text/plain'] = text;
  if (html !== undefined) rec['text/html'] = html;
  if (image) rec['image/png'] = new Blob([image.toPNG()], { type: 'image/png' });
  clipboard.clear();
  await clipboard.write([new ClipboardItem(rec)]);
}

/** 16x16 红色方块 PNG */
function makePng() {
  const buf = Buffer.alloc(16 * 16 * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = 0; // B
    buf[i + 1] = 0; // G
    buf[i + 2] = 255; // R
    buf[i + 3] = 255; // A
  }
  return nativeImage.createFromBitmap(buf, { width: 16, height: 16 });
}

module.exports = async function ({ app, win }) {
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const only = (process.env.MARKEASY_E2E_ONLY || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const list = only.length ? MODULES.filter((m) => only.includes(m.id)) : MODULES;
  const unknown = only.filter((id) => !MODULES.some((m) => m.id === id));
  if (unknown.length) console.log(`未知模块：${unknown.join(', ')}（可用：${MODULES.map((m) => m.id).join(', ')}）`);

  /** 每个模块开始前恢复干净状态：关闭所有标签（丢弃未保存）、关闭弹窗、恢复默认设置 */
  const reset = () =>
    js(`(async () => {
      const m = window.__markeasy;
      if (!window.__origAsk) window.__origAsk = ME.ask;
      ME.ask = async () => 1;
      document.querySelectorAll('dialog[open]').forEach((d) => d.close());
      for (const t of m.state.tabs.slice()) await m.closeTab(t.file);
      ME.ask = window.__origAsk;
      m.dryRunExternal = false;
      await m.resetSettings({ viewMode: 'split', settingsTab: 'appearance', sidebarVisible: true });
      document.querySelectorAll('.toast').forEach((t) => t.remove());
      return 0;
    })()`);

  await sleep(600);
  const summary = [];
  for (const mod of list) {
    const results = [];
    const check = (name, ok, detail = '') => {
      results.push({ name, ok: !!ok });
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
    };
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `markeasy-e2e-${mod.id}-`));
    const t = {
      app,
      win,
      js,
      check,
      sleep,
      root,
      fs,
      path,
      os,
      clipboard,
      nativeImage,
      writeClip,
      makePng,
      /** 把本模块的临时目录设为工作区根目录（写好测试文件后调用） */
      useRoot: async () => {
        await js(`window.__markeasy.setRoot(${JSON.stringify(root)})`);
        await sleep(300);
      }
    };
    console.log(`\n▶ ${mod.id}  ${mod.title}`);
    const started = Date.now();
    try {
      await reset();
      await mod.run(t);
    } catch (err) {
      check('脚本异常', false, err.stack);
    }
    const failed = results.filter((r) => !r.ok).length;
    summary.push({ id: mod.id, total: results.length, failed, ms: Date.now() - started });
  }

  if (process.env.MARKEASY_SCREENSHOT) {
    fs.writeFileSync(process.env.MARKEASY_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
  }

  const total = summary.reduce((n, s) => n + s.total, 0);
  const failed = summary.reduce((n, s) => n + s.failed, 0);
  console.log('\n模块汇总：');
  for (const s of summary) {
    console.log(`  ${s.failed ? '✗' : '✓'} ${s.id.padEnd(14)} ${String(s.total - s.failed).padStart(3)}/${String(s.total).padEnd(3)} ${(s.ms / 1000).toFixed(1)}s`);
  }
  console.log(`\n${total - failed}/${total} passed（${summary.length}/${MODULES.length} 个模块）`);
  setTimeout(() => app.exit(failed || !summary.length ? 1 : 0), 200);
};
