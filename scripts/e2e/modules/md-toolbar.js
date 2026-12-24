'use strict';

/** 编辑器格式工具栏：标题、加粗、列表、代码块、图片、表格 */
module.exports = {
  id: 'md-toolbar',
  title: '编辑器格式工具栏：标题、加粗、列表、代码块、图片、表格',
  /** 改动这些文件时会自动运行本模块（npm run test:e2e） */
  covers: ['src/renderer/js/md-toolbar.js', 'src/renderer/js/editor.js', 'src/renderer/js/table-paste.js', 'src/main/main.js', 'src/preload/preload.js'],

  async run(t) {
    const { js, check, sleep, root, fs, path, makePng } = t;
    fs.mkdirSync(path.join(root, '图库'), { recursive: true });
    fs.writeFileSync(path.join(root, '图库', '截图 一.png'), makePng().toPNG());
    fs.writeFileSync(path.join(root, '图库', 'b.png'), makePng().toPNG());
    const md = path.join(root, '工具栏.md');
    fs.writeFileSync(md, '');
    await t.useRoot();

    const bar = () => js(`({ hidden: document.getElementById('md-toolbar').hidden, disabled: document.getElementById('md-toolbar').classList.contains('disabled'), n: document.querySelectorAll('#md-toolbar .tb-btn').length })`);
    let b = await bar();
    check('没有打开文件时工具栏禁用', !b.hidden && b.disabled && b.n === 12, JSON.stringify(b));
    await js(`window.__markeasy.openFile(${JSON.stringify(md)})`);
    await sleep(300);
    b = await bar();
    check('打开文件后工具栏可用', !b.disabled, JSON.stringify(b));

    /** 设置内容与选区（用 | 表示光标，[ ] 表示选区） */
    const setDoc = (text) =>
      js(`(() => {
        const cm = window.__markeasy.editor.cm; const src = ${JSON.stringify(text)};
        const a = src.indexOf('['), z = src.indexOf(']'), c = src.indexOf('|');
        if (a >= 0) { const v = src.replace('[', '').replace(']', ''); cm.setValue(v); cm.setSelection(cm.posFromIndex(a), cm.posFromIndex(z - 1)); }
        else { cm.setValue(src.replace('|', '')); cm.setCursor(cm.posFromIndex(c < 0 ? src.length : c)); }
        cm.focus(); return 0;
      })()`);
    const click = (act) => js(`(() => { const b = document.querySelector('#md-toolbar [data-act="${act}"]'); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); b.click(); return 0; })()`);
    const val = () => js(`window.__markeasy.editor.getValue()`);
    const sel = () => js(`window.__markeasy.editor.cm.getSelection()`);
    const pickMenu = (i) => js(`(() => { const it = document.querySelectorAll('.tb-pop .tb-menu-item')[${i}]; it.click(); return 0; })()`);

    // 行内格式
    await setDoc('前 [文字] 后');
    await click('bold');
    check('加粗：包裹选中文字，再点一次取消', (await val()) === '前 **文字** 后', JSON.stringify(await val()));
    await click('bold');
    check('加粗再次点击取消', (await val()) === '前 文字 后', JSON.stringify(await val()));
    await setDoc('|');
    await click('italic');
    check('斜体：无选区时插入占位并选中', (await val()) === '*斜体*' && (await sel()) === '斜体');
    await setDoc('[a.b()]');
    await click('code');
    check('行内代码', (await val()) === '`a.b()`');
    const focused = await js(`window.__markeasy.editor.hasFocus()`);
    check('点击工具栏按钮后焦点仍在编辑器', focused);

    // 标题
    await setDoc('标题文字|');
    await click('heading');
    await sleep(100);
    const hItems = await js(`document.querySelectorAll('.tb-pop .tb-menu-item').length`);
    await pickMenu(1);
    check('标题菜单（H1–H6 + 正文）→ 设为二级标题', hItems === 7 && (await val()) === '## 标题文字', `${hItems} ${JSON.stringify(await val())}`);
    await click('heading');
    await pickMenu(2);
    check('切换为三级标题（替换而非叠加）', (await val()) === '### 标题文字');
    await click('heading');
    await pickMenu(6);
    check('「正文」取消标题', (await val()) === '标题文字');

    // 引用、链接
    await setDoc('[第一行\n第二行]');
    await click('quote');
    check('引用：多行逐行加 >', (await val()) === '> 第一行\n> 第二行');
    await setDoc('[官网]');
    await click('link');
    check('链接：选中文字作为链接文字，选中地址', (await val()) === '[官网](https://)' && (await sel()) === 'https://', JSON.stringify(await sel()));

    // 列表
    await setDoc('[苹果\n香蕉\n\n橙子]');
    await click('ul');
    check('无序列表：多行逐行添加（跳过空行）', (await val()) === '- 苹果\n- 香蕉\n\n- 橙子', JSON.stringify(await val()));
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.setSelection({ line: 0, ch: 0 }, { line: 3, ch: 4 }); return 0; })()`);
    await click('ol');
    check('无序列表转有序列表并重新编号', (await val()) === '1. 苹果\n2. 香蕉\n\n3. 橙子', JSON.stringify(await val()));
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.setSelection({ line: 0, ch: 0 }, { line: 3, ch: 5 }); return 0; })()`);
    await click('ol');
    check('再次点击有序列表 → 取消列表', (await val()) === '苹果\n香蕉\n\n橙子', JSON.stringify(await val()));

    // 核对清单
    await setDoc('|');
    await click('task');
    check('制作核对清单：无选区时插入 - [ ] 且光标在末尾', (await val()) === '- [ ] \n' && (await js(`window.__markeasy.editor.cm.getCursor().ch`)) === 6, JSON.stringify(await val()));
    await js(`(() => {
      const cm = window.__markeasy.editor.cm;
      cm.setValue('- [ ] 第一项');
      cm.setCursor({ line: 0, ch: cm.getLine(0).length });
      cm.execCommand('newlineAndIndentContinueMarkdownList');
      return 0;
    })()`);
    check('核对清单回车自动续接下一项', (await val()) === '- [ ] 第一项\n- [ ] ', JSON.stringify(await val()));
    await setDoc('[苹果\n香蕉\n\n橙子]');
    await click('task');
    check('制作核对清单：多行选区逐行转为任务项（跳过空行）', (await val()) === '- [ ] 苹果\n- [ ] 香蕉\n\n- [ ] 橙子', JSON.stringify(await val()));
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.setSelection({ line: 0, ch: 0 }, { line: 3, ch: 6 }); return 0; })()`);
    await click('task');
    check('再次点击制作核对清单 → 还原为普通文本', (await val()) === '苹果\n香蕉\n\n橙子', JSON.stringify(await val()));

    // 代码块
    await setDoc('正文|');
    await click('codeblock');
    await sleep(100);
    const langs = await js(`Array.from(document.querySelectorAll('.tb-pop .tb-menu-item')).map(i => i.textContent).slice(0, 3)`);
    await js(`(() => { const it = Array.from(document.querySelectorAll('.tb-pop .tb-menu-item')).find(i => i.textContent.startsWith('Python')); it.click(); return 0; })()`);
    const afterCode = await js(`({ v: window.__markeasy.editor.getValue(), c: window.__markeasy.editor.cm.getCursor() })`);
    check('插入代码块（选语言）：作为独立段落，光标在代码块内', afterCode.v === '正文\n\n```python\n\n```\n' && afterCode.c.line === 3 && afterCode.c.ch === 0, JSON.stringify(afterCode) + ' ' + JSON.stringify(langs));
    await setDoc('[let a = 1]');
    await click('codeblock');
    await js(`(() => { const f = document.querySelector('.tb-pop .tb-custom'); f.querySelector('input').value = 'kotlin'; f.requestSubmit(); return 0; })()`);
    check('选中代码后插入代码块：包裹选中内容，支持自定义语言', (await val()) === '```kotlin\nlet a = 1\n```\n', JSON.stringify(await val()));

    // 表格
    await setDoc('表格前|');
    await click('table');
    await sleep(100);
    const grid = await js(`document.querySelectorAll('.tb-pop .tb-grid i').length`);
    await js(`(() => { const c = document.querySelector('.tb-pop .tb-grid i[data-r="3"][data-c="4"]'); c.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); return document.querySelector('.tb-pop .tb-table-label').textContent; })()`).then((l) => (t.lastLabel = l));
    await js(`document.querySelector('.tb-pop .tb-grid i[data-r="3"][data-c="4"]').click()`);
    const tbl = await val();
    const tSel = await sel();
    check(
      '表格：网格选择 3 行 × 4 列 → 插入带表头的表格并选中第一个表头',
      grid === 80 && t.lastLabel === '3 行 × 4 列（含表头）' && tbl === '表格前\n\n| 列1 | 列2 | 列3 | 列4 |\n| --- | --- | --- | --- |\n|     |     |     |     |\n|     |     |     |     |\n' && tSel === '列1',
      JSON.stringify({ grid, label: t.lastLabel, tbl, tSel })
    );
    await setDoc('|');
    await click('table');
    await js(`(() => { const f = document.querySelector('.tb-pop .tb-table-form'); f.rows.value = 12; f.cols.value = 2; f.requestSubmit(); return 0; })()`);
    const big = await val();
    check('表格：输入行列数插入大表格（12 行 × 2 列）', big.trim().split('\n').length === 13 && big.startsWith('| 列1 | 列2 |'), JSON.stringify(big.slice(0, 60)));

    // 图片：网络地址
    await setDoc('[架构图]');
    await js(`window.__stubPrompt = ME.prompt; ME.prompt = async (o) => { window.__promptValue = o.value; return 'https://example.com/a b/arch.png'; }; 0`);
    await click('image');
    await pickMenu(1);
    await sleep(200);
    check('网络图片：选中文字作为说明，地址中的空格转义', (await val()) === '![架构图](https://example.com/a%20b/arch.png)', JSON.stringify(await val()));
    await js(`ME.prompt = window.__stubPrompt; 0`);

    // 图片：本地选择（替换系统对话框）
    await setDoc('|');
    const picks = [path.join(root, '图库', '截图 一.png'), path.join(root, '图库', 'b.png')];
    await js(`window.__markeasy.mdToolbar.opts.pickImages = async () => ${JSON.stringify(picks)}; 0`);
    await click('image');
    await pickMenu(0);
    await sleep(600);
    const local = await val();
    const assets = fs.existsSync(path.join(root, 'assets')) ? fs.readdirSync(path.join(root, 'assets')).sort() : [];
    check('本地图片：多选后复制到 assets 并插入相对路径', local === '![截图-一](assets/%E6%88%AA%E5%9B%BE-%E4%B8%80.png)\n![b](assets/b.png)' && assets.join(',') === 'b.png,截图-一.png', JSON.stringify({ local, assets }));
    await sleep(500);
    const imgsOk = await js(`Array.from(document.querySelectorAll('#preview img')).map(i => i.naturalWidth > 0)`);
    check('插入的本地图片在预览中正常显示', imgsOk.length === 2 && imgsOk.every(Boolean), JSON.stringify(imgsOk));

    // Esc 关闭弹出层；点击外部关闭
    await click('table');
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 0`);
    const popAfterEsc = await js(`!!document.querySelector('.tb-pop')`);
    await click('heading');
    await js(`document.getElementById('preview').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); 0`);
    const popAfterOut = await js(`!!document.querySelector('.tb-pop')`);
    check('Esc / 点击外部关闭弹出菜单', !popAfterEsc && !popAfterOut);

    // 设置中隐藏工具栏
    await js(`(async () => { const m = window.__markeasy; await m.resetSettings({ showFormatToolbar: false }); return 0; })()`);
    await sleep(200);
    b = await bar();
    check('设置「显示格式工具栏」关闭后隐藏', b.hidden, JSON.stringify(b));
    await js(`window.__markeasy.save()`);
  }
};
