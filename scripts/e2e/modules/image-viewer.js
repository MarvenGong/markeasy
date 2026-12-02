'use strict';

/** 图片查看器：文件树 / 预览区打开、切换、双击 */
module.exports = {
  id: 'image-viewer',
  title: '图片查看器：文件树 / 预览区打开、切换、双击',
  /** 改动这些文件时会自动运行本模块（npm run test:e2e） */
  covers: ['src/renderer/js/image-viewer.js', 'src/renderer/js/tree.js'],

  async run(t) {
    const { win, js, check, sleep, root, fs, path, makePng } = t;
    const dir = path.join(root, '笔记', '2026');
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'assets', 'image-1.png'), makePng().toPNG());
    fs.writeFileSync(path.join(dir, 'assets', 'image-2.png'), makePng().toPNG());
    const created = path.join(dir, '测试文档.md');
    fs.writeFileSync(created, '![a](assets/image-1.png)\n![b](assets/image-2.png)\n');
    await t.useRoot();
    await js(`window.__markeasy.openFile(${JSON.stringify(created)})`);
    await sleep(600);

    /* ---------------- 图片查看 ---------------- */
    const assetsDir = path.join(dir, 'assets');
    await js(`(async () => {
      const m = window.__markeasy;
      m.state.settings = await window.api.settings.set({ showAllFiles: true });
      await m.tree.refresh();
      await m.tree.expand(${JSON.stringify(assetsDir)});
      m.dryRunExternal = true;
    })()`);
    await sleep(200);
    const imgRows = await js(`Array.from(document.querySelectorAll('.tree-row.is-image')).map(r => r.dataset.path)`);
    check('文件树中显示 assets 下的图片', imgRows.length >= 2, `${imgRows.length} 张`);

    const clickRow = (p, detail) =>
      js(`document.querySelector('.tree-row[data-path=${JSON.stringify(JSON.stringify(p)).slice(1, -1)}]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: ${detail} }))`);
    const dblRow = (p) =>
      js(`document.querySelector('.tree-row[data-path=${JSON.stringify(JSON.stringify(p)).slice(1, -1)}]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))`);
    const viewerState = () =>
      js(`({ open: document.getElementById('image-viewer').open, w: document.getElementById('iv-img').naturalWidth, name: document.getElementById('iv-name').textContent, counter: document.getElementById('iv-counter').textContent, meta: document.getElementById('iv-meta').textContent })`);

    const toastsBefore = await js(`document.querySelectorAll('.toast').length`);
    await clickRow(imgRows[0], 1);
    await sleep(500);
    let vs = await viewerState();
    check('单击图片 → 应用内预览加载成功', vs.open && vs.w > 0 && vs.name === path.basename(imgRows[0]), JSON.stringify(vs));
    check('预览显示尺寸/大小与序号', /16 × 16/.test(vs.meta) && /B/.test(vs.meta) && vs.counter === `1 / ${imgRows.length}`, `${vs.meta} | ${vs.counter}`);
    const toastsAfter = await js(`Array.from(document.querySelectorAll('.toast')).slice(${toastsBefore}).map(t => t.textContent)`);
    check('不再提示“只能打开 Markdown 文件”', !toastsAfter.some((t) => t.includes('只能打开')), JSON.stringify(toastsAfter));

    await js(`document.getElementById('image-viewer').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    await sleep(300);
    vs = await viewerState();
    check('→ 切换到下一张', vs.name === path.basename(imgRows[1]) && vs.counter === `2 / ${imgRows.length}`, vs.name);
    await js(`document.getElementById('iv-close').click()`);
    await sleep(100);
    check('关闭查看器', !(await viewerState()).open);

    // 双击：click(1) + click(2) + dblclick → 用系统默认应用打开，且不弹出应用内预览
    await clickRow(imgRows[0], 1);
    await clickRow(imgRows[0], 2);
    await dblRow(imgRows[0]);
    await sleep(500);
    vs = await viewerState();
    const ext = await js(`window.__markeasy.lastExternal`);
    check('双击图片 → 调用系统默认应用打开', ext === imgRows[0] && !vs.open, `${ext} | viewerOpen=${vs.open}`);

    // 预览区点击图片
    await js(`document.querySelector('#preview img').click()`);
    await sleep(400);
    vs = await viewerState();
    check('点击预览区图片 → 打开查看器', vs.open && vs.w > 0, JSON.stringify(vs));
    if (process.env.MARKEASY_VIEWER_SHOT) {
      fs.writeFileSync(process.env.MARKEASY_VIEWER_SHOT, (await win.webContents.capturePage()).toPNG());
    }
    await js(`document.getElementById('iv-close').click()`);

    // 双击目录不会“展开又收起”
    const assetsOpenBefore = await js(`window.__markeasy.tree.expanded.has(${JSON.stringify(assetsDir)})`);
    await clickRow(assetsDir, 1);
    await clickRow(assetsDir, 2);
    await dblRow(assetsDir);
    await sleep(200);
    const assetsOpenAfter = await js(`window.__markeasy.tree.expanded.has(${JSON.stringify(assetsDir)})`);
    check('双击目录只切换一次展开状态', assetsOpenBefore !== assetsOpenAfter, `${assetsOpenBefore} → ${assetsOpenAfter}`);
    await js(`(async () => { const m = window.__markeasy; m.dryRunExternal = false; m.state.settings = await window.api.settings.set({ showAllFiles: false }); await m.tree.refresh(); })()`);
  }
};
