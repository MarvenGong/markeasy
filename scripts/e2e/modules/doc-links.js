'use strict';

/** 从文件树拖拽生成文档链接、点击链接打开 */
module.exports = {
  id: 'doc-links',
  title: '从文件树拖拽生成文档链接、点击链接打开',
  /** 改动这些文件时会自动运行本模块（npm run test:e2e） */
  covers: ['src/renderer/js/tree.js', 'src/renderer/js/editor.js', 'src/renderer/js/util.js', 'src/renderer/js/preview.js', 'src/renderer/js/tabs.js'],

  async run(t) {
    const { win, js, check, sleep, root, fs, path, makePng } = t;
    await t.useRoot();
    let content;

    /* ---------------- 文件树拖入编辑器 → 文档链接 ---------------- */
    const linkDir = path.join(root, '链接');
    fs.mkdirSync(path.join(linkDir, '项目', 'assets'), { recursive: true });
    fs.mkdirSync(path.join(linkDir, '会议'), { recursive: true });
    const lk = (n) => path.join(linkDir, n);
    fs.writeFileSync(lk('项目/需求.md'), '# 需求\n\n开头\n');
    fs.writeFileSync(lk('会议/周会 (11月).md'), '# 周会\n\n' + '段落\n\n'.repeat(60) + '## 结论\n\n完成\n\n' + '后续\n\n'.repeat(60));
    fs.writeFileSync(lk('项目/设计.md'), '# 设计\n');
    fs.writeFileSync(lk('项目/assets/图.png'), makePng().toPNG());
    await js(`(async () => { const m = window.__markeasy; m.state.settings = await window.api.settings.set({ showAllFiles: true, viewMode: 'split' }); m.onMenuAction('view-mode', 'split'); await m.tree.refresh(); })()`);
    await js(`window.__markeasy.openFile(${JSON.stringify(lk('项目/需求.md'))})`);
    for (const d of ['链接', '链接/会议', '链接/项目', '链接/项目/assets']) await js(`window.__markeasy.tree.expand(${JSON.stringify(path.join(root, d))})`);
    await sleep(400);

    /** 模拟从文件树拖一行到编辑器的某一行行尾 */
    const dragTreeToEditor = (file, line) =>
      js(`(() => {
        const row = window.__markeasy.tree.findRow(${JSON.stringify(file)});
        if (!row) return 'no-row';
        if (!row.draggable) return 'not-draggable';
        const dt = new DataTransfer();
        row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
        const cm = window.__markeasy.editor.cm;
        const c = cm.charCoords({ line: ${line}, ch: cm.getLine(${line}).length }, 'window');
        const target = document.querySelector('.CodeMirror-lines');
        target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: c.right + 2, clientY: (c.top + c.bottom) / 2 }));
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: c.right + 2, clientY: (c.top + c.bottom) / 2 }));
        row.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
        return 'ok';
      })()`);

    let dr2 = await dragTreeToEditor(lk('会议/周会 (11月).md'), 2);
    await sleep(300);
    content = await js(`window.__markeasy.editor.getValue()`);
    check('从文件树拖文档到编辑器 → 在落点插入相对路径链接', dr2 === 'ok' && content === '# 需求\n\n开头[周会 (11月)](../会议/周会%20%2811月%29.md)\n', dr2 + ' ' + JSON.stringify(content));
    dr2 = await dragTreeToEditor(lk('项目/assets/图.png'), 0);
    await sleep(300);
    content = await js(`window.__markeasy.editor.getValue()`);
    check('拖入图片 → 插入图片引用（不复制文件）', content.startsWith('# 需求![图](assets/图.png)\n') && fs.readdirSync(lk('项目/assets')).length === 1, JSON.stringify(content));
    // 拖到选中的文字上：用选中文字作为链接文字
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.setValue('参见设计文档。\\n'); cm.setSelection({ line: 0, ch: 2 }, { line: 0, ch: 6 }); })()`);
    await js(`(() => {
      const row = window.__markeasy.tree.findRow(${JSON.stringify(lk('项目/设计.md'))}); const dt = new DataTransfer();
      row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      const cm = window.__markeasy.editor.cm; const c = cm.charCoords({ line: 0, ch: 4 }, 'window');
      document.querySelector('.CodeMirror-lines').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: c.left + 1, clientY: (c.top + c.bottom) / 2 }));
    })()`);
    await sleep(300);
    content = await js(`window.__markeasy.editor.getValue()`);
    check('拖到选中的文字上 → 选中文字变成链接', content === '参见[设计文档](设计.md)。\n', JSON.stringify(content));
    const dirDrag = await js(`(() => { const r = window.__markeasy.tree.findRow(${JSON.stringify(path.join(linkDir, '会议'))}); return r.draggable; })()`);
    check('文件夹不可拖拽', dirDrag === false);

    // 预览中点击链接 → 在新标签打开目标文档；带 #锚点 时滚到对应标题
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.setValue('# 需求\\n\\n[周会](../会议/周会%20%2811月%29.md)\\n\\n[结论](../会议/周会%20%2811月%29.md#结论)\\n\\n[不存在](没有.md)\\n'); })()`);
    await js(`window.__markeasy.save()`);
    await sleep(500);
    const tabsBefore = await js(`window.__markeasy.state.tabs.length`);
    await js(`document.querySelectorAll('#preview a')[0].click()`);
    await sleep(600);
    let opened = await js(`({ file: window.__markeasy.state.file, n: window.__markeasy.state.tabs.length, root: window.__markeasy.state.root })`);
    check('预览中点击文档链接 → 新标签打开目标文档', opened.file === lk('会议/周会 (11月).md') && opened.n === tabsBefore + 1, JSON.stringify(opened));
    await js(`window.__markeasy.activateTab(${JSON.stringify(lk('项目/需求.md'))})`);
    await sleep(400);
    await js(`document.querySelectorAll('#preview a')[1].click()`);
    await sleep(800);
    const anchor = await js(`(() => { const h = Array.from(document.querySelectorAll('#preview h2')).find(h => h.textContent === '结论'); const r = h.getBoundingClientRect(); const p = document.getElementById('preview-pane').getBoundingClientRect(); return { file: window.__markeasy.state.file, n: window.__markeasy.state.tabs.length, top: Math.round(r.top - p.top), scroll: document.getElementById('preview-pane').scrollTop }; })()`);
    check('已打开的文档直接切换标签；#标题 锚点滚动到对应位置', anchor.file === lk('会议/周会 (11月).md') && anchor.n === tabsBefore + 1 && anchor.scroll > 100 && Math.abs(anchor.top) < 60, JSON.stringify(anchor));
    await js(`window.__markeasy.activateTab(${JSON.stringify(lk('项目/需求.md'))})`);
    await sleep(400);
    await js(`document.querySelectorAll('#preview a')[2].click()`);
    await sleep(400);
    const missingLink = await js(`({ file: window.__markeasy.state.file, toast: Array.from(document.querySelectorAll('.toast')).map(t => t.textContent).join('|') })`);
    check('链接的文档不存在时提示，不新开标签', missingLink.file === lk('项目/需求.md') && missingLink.toast.includes('链接的文档不存在'), JSON.stringify(missingLink));

    // 源码中 Mod+点击链接
    await js(`window.__markeasy.closeTab(${JSON.stringify(lk('会议/周会 (11月).md'))})`);
    await sleep(300);
    const modKey = process.platform === 'darwin' ? 'metaKey' : 'ctrlKey';
    await js(`(() => {
      const cm = window.__markeasy.editor.cm; const c = cm.charCoords({ line: 2, ch: 3 }, 'window');
      cm.getWrapperElement().querySelector('.CodeMirror-lines').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ${modKey}: true, clientX: c.left + 1, clientY: (c.top + c.bottom) / 2 }));
    })()`);
    await sleep(600);
    opened = await js(`({ file: window.__markeasy.state.file, sel: window.__markeasy.editor.cm.listSelections().length })`);
    check(`编辑器中 ${process.platform === 'darwin' ? '⌘' : 'Ctrl'}+点击链接 → 打开目标文档`, opened.file === lk('会议/周会 (11月).md'), JSON.stringify(opened));

    // 从文件树拖到标签栏 → 打开
    await js(`(() => {
      const row = window.__markeasy.tree.findRow(${JSON.stringify(lk('项目/设计.md'))}); const dt = new DataTransfer();
      row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      const bar = document.getElementById('tabbar'); const r = bar.getBoundingClientRect();
      bar.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 20, clientY: r.top + 10 }));
      bar.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 20, clientY: r.top + 10 }));
    })()`);
    await sleep(500);
    check('从文件树拖文档到标签栏 → 在新标签中打开', (await js(`window.__markeasy.state.file`)) === lk('项目/设计.md'));
    await js(`(async () => { ME.ask = async () => 1; const m = window.__markeasy; for (const t of m.state.tabs.slice()) await m.closeTab(t.file); m.state.settings = await window.api.settings.set({ showAllFiles: false }); await m.tree.refresh(); })()`);
    await sleep(300);
  }
};
