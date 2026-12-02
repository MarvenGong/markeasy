'use strict';

/** 多标签页：打开切换、未保存提示、横向滚动、拖动排序 */
module.exports = {
  id: 'tabs',
  title: '多标签页：打开切换、未保存提示、横向滚动、拖动排序',
  /** 改动这些文件时会自动运行本模块（npm run test:e2e） */
  covers: ['src/renderer/js/tabs.js', 'src/renderer/js/app.js', 'src/main/main.js', 'src/main/menu.js'],

  async run(t) {
    const { win, js, check, sleep, root, fs, path, makePng } = t;
    await t.useRoot();

    /* ---------------- 多标签页 ---------------- */
    const tabDir = path.join(root, '标签');
    fs.mkdirSync(path.join(tabDir, 'a'), { recursive: true });
    fs.mkdirSync(path.join(tabDir, 'b'), { recursive: true });
    const tf = (n) => path.join(tabDir, n);
    for (const n of ['一.md', '二.md', '三.md']) fs.writeFileSync(tf(n), `# ${n}\n`);
    fs.writeFileSync(tf('a/同名.md'), '# A\n');
    fs.writeFileSync(tf('b/同名.md'), '# B\n');
    const tabsInfo = () =>
      js(`(() => { const m = window.__markeasy; return { files: m.state.tabs.map(t => t.file), active: m.state.file, dom: Array.from(document.querySelectorAll('#tabbar .tab')).map(e => ({ name: e.querySelector('.tab-name').textContent, hint: e.querySelector('.tab-hint').textContent, active: e.classList.contains('active'), dirty: e.classList.contains('dirty') })) }; })()`);
    // 关掉之前用例留下的标签，从干净状态开始
    await js(`(async () => { const m = window.__markeasy; m.state.settings.autoSave = true; for (const t of m.state.tabs.slice()) await m.closeTab(t.file); })()`);
    await js(`window.__markeasy.state.settings.autoSave = false`);
    for (const n of ['一.md', '二.md', '三.md']) await js(`window.__markeasy.openFile(${JSON.stringify(tf(n))})`);
    await sleep(300);
    let ti = await tabsInfo();
    check('依次打开 3 个文件 → 3 个标签页，激活最后打开的', JSON.stringify(ti.dom.map((d) => d.name)) === '["一.md","二.md","三.md"]' && ti.active === tf('三.md') && ti.dom[2].active, JSON.stringify(ti.dom));

    // 文件树单击已打开的文件 → 切换，不新增
    await js(`(async () => { await window.__markeasy.tree.expand(${JSON.stringify(tabDir)}); const r = window.__markeasy.tree.findRow(${JSON.stringify(tf('一.md'))}); r.click(); })()`);
    await sleep(400);
    ti = await tabsInfo();
    check('单击文件树中已打开的文件 → 切换到该标签，不新增', ti.files.length === 3 && ti.active === tf('一.md') && ti.dom[0].active, JSON.stringify(ti));

    // 新文件插在当前标签右侧
    await js(`window.__markeasy.openFile(${JSON.stringify(tf('a/同名.md'))})`);
    await js(`window.__markeasy.openFile(${JSON.stringify(tf('b/同名.md'))})`);
    await sleep(300);
    ti = await tabsInfo();
    check('新标签插在当前标签右侧；同名文件显示所在目录', JSON.stringify(ti.dom.map((d) => d.name + (d.hint ? '(' + d.hint + ')' : ''))) === '["一.md","同名.md(标签/a)","同名.md(标签/b)","二.md","三.md"]', JSON.stringify(ti.dom));

    // 各标签内容、未保存状态、撤销历史互相独立
    await js(`window.__markeasy.activateTab(${JSON.stringify(tf('一.md'))})`);
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.replaceRange('第一处修改\\n', { line: 1, ch: 0 }); })()`);
    await js(`window.__markeasy.activateTab(${JSON.stringify(tf('二.md'))})`);
    await sleep(200);
    const v2 = await js(`window.__markeasy.editor.getValue()`);
    await js(`window.__markeasy.activateTab(${JSON.stringify(tf('一.md'))})`);
    await sleep(300);
    const v1 = await js(`window.__markeasy.editor.getValue()`);
    ti = await tabsInfo();
    const dirtyMap = Object.fromEntries(ti.dom.map((d, i) => [path.basename(ti.files[i]) + i, d.dirty]));
    const previewH1 = await js(`document.querySelector('#preview h1').textContent`);
    check('切换标签后内容保留、预览跟随切换', v1 === '# 一.md\n第一处修改\n' && v2 === '# 二.md\n' && previewH1 === '一.md', JSON.stringify({ v1, v2, previewH1 }));
    check('只有改过的标签显示未保存圆点', ti.dom[0].dirty && ti.dom.slice(1).every((d) => !d.dirty), JSON.stringify(dirtyMap));
    await js(`window.__markeasy.editor.cm.undo()`);
    const undone = await js(`({ v: window.__markeasy.editor.getValue(), dirty: window.__markeasy.state.dirty })`);
    check('每个标签有独立的撤销历史（撤销后恢复为已保存状态）', undone.v === '# 一.md\n' && undone.dirty === false, JSON.stringify(undone));
    const editedOnMac = process.platform === 'darwin' ? win.isDocumentEdited() : false;
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.replaceRange('改动\\n', { line: 1, ch: 0 }); })()`);
    await sleep(150);
    if (process.platform === 'darwin') check('有未保存标签时窗口标记为已编辑（关闭时会提示）', !editedOnMac && win.isDocumentEdited());

    // 关闭未保存的标签：取消 / 不保存 / 保存
    await js(`window.__asked = []; window.__answer = 2; ME.ask = async (msg, o) => { window.__asked.push(msg + '|' + o.buttons.join('/')); return window.__answer; }; 0`);
    await js(`window.__markeasy.onMenuAction('close-tab').then(() => 0)`);
    await sleep(200);
    ti = await tabsInfo();
    let asked = await js(`window.__asked`);
    check('关闭未保存标签时提示「保存 / 不保存 / 取消」，取消则保留', ti.files.length === 5 && asked.length === 1 && asked[0] === '是否保存对 “一.md” 的修改？|保存/不保存/取消', JSON.stringify(asked));
    await js(`window.__answer = 1`);
    await js(`window.__markeasy.onMenuAction('close-tab').then(() => 0)`);
    await sleep(300);
    ti = await tabsInfo();
    check('选择「不保存」→ 关闭标签、磁盘内容不变，并激活右侧标签', ti.files.length === 4 && !ti.files.includes(tf('一.md')) && fs.readFileSync(tf('一.md'), 'utf8') === '# 一.md\n' && ti.active === tf('a/同名.md'), JSON.stringify(ti.files.map((f) => path.basename(f))) + ' active=' + ti.active);
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.replaceRange('保存我\\n', { line: 1, ch: 0 }); })()`);
    await js(`window.__answer = 0`);
    await js(`window.__markeasy.onMenuAction('close-tab').then(() => 0)`);
    await sleep(400);
    check('选择「保存」→ 写入磁盘后关闭', fs.readFileSync(tf('a/同名.md'), 'utf8') === '# A\n保存我\n' && !(await js(`window.__markeasy.state.tabs.some(t => t.file === ${JSON.stringify(tf('a/同名.md'))})`)));

    // 未修改的标签直接关闭；重新打开关闭的标签页
    asked = await js(`window.__asked = []; window.__markeasy.onMenuAction('close-tab').then(() => window.__asked)`);
    await sleep(200);
    ti = await tabsInfo();
    check('未修改的标签直接关闭，不提示', asked.length === 0 && ti.files.length === 2, JSON.stringify(ti.files.map((f) => path.basename(f))));
    await js(`window.__markeasy.onMenuAction('reopen-tab').then(() => 0)`);
    await sleep(400);
    ti = await tabsInfo();
    check('重新打开最近关闭的标签页', ti.active === tf('b/同名.md') && ti.files.length === 3, ti.active);

    // 点击标签上的 × 关闭；Ctrl+Tab 切换
    await js(`window.__markeasy.onMenuAction('next-tab', 1); 0`);
    const afterNext = await js(`window.__markeasy.state.file`);
    await js(`document.querySelector('#tabbar .tab.active .tab-close').click()`);
    await sleep(300);
    ti = await tabsInfo();
    check('下一个标签页 + 点击 × 关闭', afterNext !== tf('b/同名.md') && ti.files.length === 2 && !ti.files.includes(afterNext), afterNext);

    // 后台标签在外部被修改 → 未改动时静默更新；被删除 → 标记为已删除
    await js(`window.__markeasy.openFile(${JSON.stringify(tf('三.md'))})`);
    await js(`window.__markeasy.openFile(${JSON.stringify(tf('二.md'))})`);
    await sleep(300);
    fs.writeFileSync(tf('三.md'), '# 三 外部修改\n');
    await sleep(1500);
    const bgVal = await js(`window.__markeasy.state.tabs.find(t => t.file === ${JSON.stringify(tf('三.md'))}).doc.getValue()`);
    check('后台标签的文件被外部修改 → 自动更新内容', bgVal === '# 三 外部修改\n', JSON.stringify(bgVal));
    fs.unlinkSync(tf('三.md'));
    await sleep(1500);
    const missing = await js(`(() => { const e = Array.from(document.querySelectorAll('#tabbar .tab')).find(e => e.querySelector('.tab-name').textContent === '三.md'); return { missing: e.classList.contains('missing'), dirty: e.classList.contains('dirty') }; })()`);
    check('标签对应的文件被删除 → 标签标记为已删除，内容保留', missing.missing && missing.dirty, JSON.stringify(missing));
    fs.writeFileSync(tf('三.md'), '# 三 外部修改\n');
    await sleep(1500);
    const back = await js(`(() => { const t = window.__markeasy.state.tabs.find(t => t.file === ${JSON.stringify(tf('三.md'))}); return { missing: t.missing, dirty: t.dirty }; })()`);
    check('文件恢复后标签恢复正常', !back.missing && !back.dirty, JSON.stringify(back));

    // 自动保存：后台标签也会按时保存
    await js(`window.__markeasy.state.settings.autoSave = true`);
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.replaceRange('自动保存\\n', { line: 1, ch: 0 }); })()`);
    await js(`window.__markeasy.activateTab(${JSON.stringify(tf('三.md'))})`);
    await sleep(1800);
    check('切走后，后台标签按时自动保存', fs.readFileSync(tf('二.md'), 'utf8') === '# 二.md\n自动保存\n');

    // 标签很多时：横向滚动、激活标签可见、所有标签列表
    const many = [];
    for (let i = 1; i <= 16; i++) {
      const f = tf(`很长的文件名用于测试标签横向滚动-${String(i).padStart(2, '0')}.md`);
      fs.writeFileSync(f, `# ${i}\n`);
      many.push(f);
    }
    for (const f of many) await js(`window.__markeasy.openFile(${JSON.stringify(f)})`);
    await sleep(500);
    const ov = await js(`(() => {
      const bar = document.getElementById('tabbar'); const sc = bar.querySelector('.tabs-scroll');
      const act = bar.querySelector('.tab.active').getBoundingClientRect(); const r = sc.getBoundingClientRect();
      return { overflow: bar.classList.contains('overflow'), canLeft: bar.classList.contains('can-left'), canRight: bar.classList.contains('can-right'), more: getComputedStyle(bar.querySelector('.tabs-more')).display !== 'none', visible: act.left >= r.left - 1 && act.right <= r.right + 1, barH: Math.round(bar.getBoundingClientRect().height), pageW: document.documentElement.scrollWidth, winW: innerWidth };
    })()`);
    check('标签超出宽度 → 横向滚动，激活标签自动滚到可见，页面不被撑宽', ov.overflow && ov.canLeft && !ov.canRight && ov.more && ov.visible && ov.barH === 36 && ov.pageW === ov.winW, JSON.stringify(ov));
    const wheel = await js(`(() => { const sc = document.querySelector('#tabbar .tabs-scroll'); const before = sc.scrollLeft; sc.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true })); return { before, after: sc.scrollLeft }; })()`);
    check('鼠标竖向滚轮可横向滚动标签栏', wheel.after < wheel.before, JSON.stringify(wheel));
    const menuInfo = await js(`(async () => {
      document.querySelector('#tabbar .tabs-more').click();
      const items = Array.from(document.querySelectorAll('#tabbar .tabs-menu-item'));
      const n = items.length; const first = items.find(i => i.textContent.includes('一') || i.textContent.includes('二'));
      first.click(); await new Promise(r => setTimeout(r, 300));
      const sc = document.querySelector('#tabbar .tabs-scroll'); const act = document.querySelector('#tabbar .tab.active').getBoundingClientRect(); const r = sc.getBoundingClientRect();
      return { n, total: window.__markeasy.state.tabs.length, hidden: document.querySelector('#tabbar .tabs-menu').hidden, active: window.__markeasy.state.file, visible: act.left >= r.left - 1 && act.right <= r.right + 1 };
    })()`);
    check('「所有标签页」列表：可选中并滚动到该标签', menuInfo.n === menuInfo.total && menuInfo.n > 16 && menuInfo.hidden && !/很长/.test(path.basename(menuInfo.active)) && menuInfo.visible, JSON.stringify(menuInfo));

    // 拖动排序：把第一个标签拖到最后
    const firstFile = await js(`window.__markeasy.state.tabs[0].file`);
    await js(`(() => {
      const tabs = document.querySelectorAll('#tabbar .tab'); const src = tabs[0]; const last = tabs[tabs.length - 1];
      document.querySelector('#tabbar .tabs-scroll').scrollLeft = 1e6;
      const dt = new DataTransfer(); const r = last.getBoundingClientRect();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      last.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.right - 3, clientY: r.top + 5 }));
      last.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.right - 3, clientY: r.top + 5 }));
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
    })()`);
    await sleep(200);
    const order = await js(`({ last: window.__markeasy.state.tabs[window.__markeasy.state.tabs.length - 1].file, domLast: Array.from(document.querySelectorAll('#tabbar .tab')).pop().title })`);
    check('拖动标签调整顺序', order.last === firstFile && order.domLast.startsWith(firstFile), JSON.stringify(order));

    // 记住打开的标签页（重启后恢复）
    await sleep(700);
    const persisted = await js(`window.api.settings.get().then(s => ({ n: s.openFiles.length, last: s.lastFile }))`);
    const stateNow = await js(`({ n: window.__markeasy.state.tabs.length, file: window.__markeasy.state.file })`);
    check('打开的标签页与当前标签写入设置，供重启恢复', persisted.n === stateNow.n && persisted.last === stateNow.file, JSON.stringify({ persisted, stateNow }));

    // 截图：多标签效果
    const tabShot = process.env.MARKEASY_SCREENSHOT ? process.env.MARKEASY_SCREENSHOT.replace(/\.png$/, '-tabs.png') : '';
    if (tabShot) {
      await js(`(() => { const t = window.__markeasy.state.tabs[2]; window.__markeasy.activateTab(t.file); const cm = window.__markeasy.editor.cm; cm.replaceRange('未保存\\n', { line: 1, ch: 0 }); window.__markeasy.state.settings.autoSave = false; })()`);
      await sleep(500);
      fs.writeFileSync(tabShot, (await win.webContents.capturePage()).toPNG());
    }
    // 收尾：全部丢弃，恢复设置
    await js(`(async () => { ME.ask = async () => 1; const m = window.__markeasy; for (const t of m.state.tabs.slice()) await m.closeTab(t.file); m.state.settings.autoSave = true; })()`);
    await sleep(300);
  }
};
