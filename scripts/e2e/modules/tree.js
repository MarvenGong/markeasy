'use strict';

/** 文件树：目录展开、新建文件、文件监听、排序方式、搜索 */
module.exports = {
  id: 'tree',
  title: '文件树：目录展开、新建文件、文件监听、排序、搜索',
  /** 改动这些文件时会自动运行本模块（npm run test:e2e） */
  covers: ['src/renderer/js/tree.js', 'src/main/fsService.js', 'src/main/settings.js', 'src/renderer/index.html'],

  async run(t) {
    const { win, js, check, sleep, root, fs, path } = t;
    // 准备多层级目录
    fs.mkdirSync(path.join(root, '笔记', '2026', '十一月', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(root, 'README.md'), '# 根目录\n\n```js\nconst a = 1;\n```\n\n- [x] 任务\n');
    fs.writeFileSync(path.join(root, '笔记', '2026', '十一月', 'deep', '深层.md'), '# 深层文件\n');
    fs.writeFileSync(path.join(root, 'ignore.txt'), 'x');

    await sleep(600);
    await js(`window.__markeasy.setRoot(${JSON.stringify(root)})`);
    await sleep(300);

    const rootRows = await js(`Array.from(document.querySelectorAll('.tree-row')).map(r => r.querySelector('.tree-name').textContent)`);
    check('文件树显示根目录内容（只显示 md 与目录）', rootRows.includes('README.md') && rootRows.includes('笔记') && !rootRows.includes('ignore.txt'), rootRows.join(','));

    // 逐级展开任意层级
    for (const seg of ['笔记', '2026', '十一月', 'deep']) {
      await js(`(() => { const r = Array.from(document.querySelectorAll('.tree-row')).find(r => r.querySelector('.tree-name').textContent === ${JSON.stringify(seg)}); r && r.click(); })()`);
      await sleep(150);
    }
    const deepRow = await js(`!!Array.from(document.querySelectorAll('.tree-row')).find(r => r.querySelector('.tree-name').textContent === '深层.md')`);
    check('多层级目录可逐级展开（4 层）', deepRow);

    // 新建文件（右键菜单的 new-file 动作走同一 IPC）
    const dir = path.join(root, '笔记', '2026');
    const created = await js(`window.api.fs.createFile(${JSON.stringify(dir)}, '测试文档')`);
    check('目录下新建文件（自动补 .md）', created === path.join(dir, '测试文档.md') && fs.existsSync(created), created);
    await sleep(500);
    const createdInTree = await js(`!!Array.from(document.querySelectorAll('.tree-row')).find(r => r.dataset.path === ${JSON.stringify(created)})`);
    check('新文件自动出现在文件树中（文件监听）', createdInTree);

    await js(`window.__markeasy.openFile(${JSON.stringify(created)})`);
    await sleep(300);
    const active = await js(`document.querySelector('.tree-row.active')?.dataset.path`);
    check('打开文件并在树中高亮', active === created);

    /* ---------------- 排序方式 ---------------- */
    const options = await js(`Array.from(document.querySelectorAll('#settings-form select[name="treeSort"] option')).map(o => o.value)`);
    check('设置中提供四种排序方式', JSON.stringify(options) === '["ctimeDesc","ctimeAsc","nameAsc","nameDesc"]', JSON.stringify(options));

    const sortDir = path.join(root, '排序');
    fs.mkdirSync(sortDir);
    fs.mkdirSync(path.join(sortDir, '目录A'));
    await sleep(40);
    fs.mkdirSync(path.join(sortDir, '目录B'));
    await sleep(40);
    fs.writeFileSync(path.join(sortDir, '10.md'), '# 10');
    await sleep(40);
    fs.writeFileSync(path.join(sortDir, '2.md'), '# 2');
    await sleep(40);
    fs.writeFileSync(path.join(sortDir, 'a.md'), '# a');
    await js(`window.__markeasy.setRoot(${JSON.stringify(sortDir)})`);
    await sleep(350);

    const rows = () => js(`Array.from(document.querySelectorAll('#tree .tree-row')).map(r => r.querySelector('.tree-name').textContent)`);
    const clickSort = async (group) => {
      await js(`document.querySelector('#tree-sortbar .tree-sort-btn[data-sort="${group}"]').click()`);
      await sleep(350);
      return rows();
    };
    const headerState = () =>
      js(`Array.from(document.querySelectorAll('#tree-sortbar .tree-sort-btn')).map(b => ({
        group: b.dataset.sort, active: b.classList.contains('active'), arrow: b.querySelector('.tree-sort-arrow').textContent
      }))`);

    // 默认创建时间倒序：目录在前，各自新创建的在上
    let sorted = await rows();
    let header = await headerState();
    check(
      '列头默认高亮“创建日期”并显示降序箭头',
      JSON.stringify(header) === '[{"group":"name","active":false,"arrow":""},{"group":"ctime","active":true,"arrow":"↓"}]',
      JSON.stringify(header)
    );
    check('默认按创建时间倒序，文件夹在前', JSON.stringify(sorted) === '["目录B","目录A","a.md","2.md","10.md"]', JSON.stringify(sorted));

    // 点“名称”：第一次升序，再点一次降序
    sorted = await clickSort('name');
    check('点击“名称”列头 → 名称升序，数字自然排序', JSON.stringify(sorted) === '["目录A","目录B","2.md","10.md","a.md"]' && (await js(`window.__markeasy.state.settings.treeSort`)) === 'nameAsc', JSON.stringify(sorted));
    header = await headerState();
    check('列头切换为“名称 ↑”', header[0].active && header[0].arrow === '↑' && !header[1].active, JSON.stringify(header));

    sorted = await clickSort('name');
    check('再次点击“名称” → 名称降序', JSON.stringify(sorted) === '["目录B","目录A","a.md","10.md","2.md"]' && (await js(`window.__markeasy.state.settings.treeSort`)) === 'nameDesc', JSON.stringify(sorted));

    // 点“创建日期”：新列默认降序，再点一次升序
    sorted = await clickSort('ctime');
    check('点击“创建日期”列头 → 默认新的在前', JSON.stringify(sorted) === '["目录B","目录A","a.md","2.md","10.md"]' && (await js(`window.__markeasy.state.settings.treeSort`)) === 'ctimeDesc', JSON.stringify(sorted));

    sorted = await clickSort('ctime');
    check('再次点击“创建日期” → 旧的在前', JSON.stringify(sorted) === '["目录A","目录B","10.md","2.md","a.md"]' && (await js(`window.__markeasy.state.settings.treeSort`)) === 'ctimeAsc', JSON.stringify(sorted));
    header = await headerState();
    check('列头切换为“创建日期 ↑”', header[1].active && header[1].arrow === '↑' && !header[0].active, JSON.stringify(header));

    /* ---------------- 搜索（侧边栏底部） ---------------- */
    const barState = await js(`(() => {
      const bar = document.getElementById('tree-searchbar');
      const input = document.getElementById('tree-search-input');
      return {
        hidden: bar.hidden,
        inSidebar: bar.parentElement.id === 'sidebar',
        atBottom: bar.parentElement.lastElementChild === bar,
        inputType: input.type
      };
    })()`);
    check('搜索框常驻侧边栏底部（无 hidden、无根节点时由 CSS 隐藏）', !barState.hidden && barState.inSidebar && barState.atBottom && barState.inputType === 'search', JSON.stringify(barState));

    const uiState = await js(`(() => {
      const field = document.querySelector('.tree-search-field');
      const icon = document.querySelector('.tree-search-icon');
      const input = document.getElementById('tree-search-input');
      const bar = document.getElementById('tree-searchbar');
      const cs = getComputedStyle(input);
      return {
        iconInsideField: !!field && field.contains(icon) && field.contains(input),
        noExtraClear: !document.getElementById('tree-search-clear'),
        inputHeight: Math.round(input.getBoundingClientRect().height),
        radius: parseFloat(cs.borderTopLeftRadius),
        paddingLeft: parseFloat(cs.paddingLeft),
        barBorderTop: getComputedStyle(bar).borderTopWidth
      };
    })()`);
    check('搜索图标位于输入框内，且无框外重复的清空按钮', uiState.iconInsideField && uiState.noExtraClear, JSON.stringify(uiState));
    check('输入框加高为药丸形、图标留白、上方无分割线', uiState.inputHeight >= 30 && uiState.radius >= 12 && uiState.paddingLeft >= 30 && uiState.barBorderTop === '0px', JSON.stringify(uiState));

    await js(`window.__markeasy.setRoot(${JSON.stringify(root)})`);
    await sleep(350);
    const typeSearch = async (q) => {
      await js(`(() => { const i = document.getElementById('tree-search-input'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(400); // 防抖 150ms + IPC 往返
    };
    const searchNames = () => js(`Array.from(document.querySelectorAll('#tree .tree-row[data-search="1"]')).map(r => r.querySelector('.tree-name').textContent)`);

    await typeSearch('深层');
    let names = await searchNames();
    check('搜索递归匹配任意层级文件', names.length === 1 && names[0] === '深层.md', JSON.stringify(names));
    const marked = await js(`!!document.querySelector('#tree .tree-row[data-search="1"] .tree-name mark')`);
    check('搜索结果高亮匹配片段', marked);
    const shownPath = await js(`document.querySelector('#tree .tree-row[data-search="1"] .tree-path')?.textContent`);
    check('搜索结果展示相对路径', (shownPath || '').replace(/[\\/]/g, '/') === '笔记/2026/十一月/deep', shownPath);

    await js(`document.querySelector('#tree .tree-row[data-search="1"]').click()`);
    await sleep(250);
    const opened = await js(`window.__markeasy.state.file`);
    check('点击搜索结果打开文件', opened === path.join(root, '笔记', '2026', '十一月', 'deep', '深层.md'), opened);

    await typeSearch('十一月');
    names = await searchNames();
    check('支持按相对路径搜索', names.includes('深层.md'), JSON.stringify(names));

    // 模拟点击输入框内原生 ×：触发 input + search 事件
    const clearSearch = async () => {
      await js(`(() => { const i = document.getElementById('tree-search-input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('search', { bubbles: true })); })()`);
      await sleep(250);
    };
    await clearSearch();
    const afterClear = await js(`({
      value: document.getElementById('tree-search-input').value,
      rows: Array.from(document.querySelectorAll('#tree .tree-row')).map(r => r.querySelector('.tree-name').textContent),
      searchRows: document.querySelectorAll('#tree .tree-row[data-search="1"]').length
    })`);
    check('清空搜索后恢复目录树', afterClear.value === '' && afterClear.searchRows === 0 && afterClear.rows.includes('README.md'), JSON.stringify(afterClear));

    await typeSearch('动态');
    const noResult = await js(`document.querySelector('#tree .tree-hint')?.textContent`);
    check('无匹配结果时给出提示', noResult === '没有找到匹配的文件', noResult);
    fs.writeFileSync(path.join(root, '笔记', '动态文档.md'), '# 动态\n');
    await sleep(700); // 文件监听 + 搜索自动刷新
    names = await searchNames();
    check('搜索状态下文件变化后自动刷新结果', names.includes('动态文档.md'), JSON.stringify(names));
    await clearSearch();

    // 大量文件：搜索框常驻底部、文件列表独立滚动不破版
    const manyDir = path.join(root, '海量文件');
    fs.mkdirSync(manyDir);
    for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(manyDir, `文件-${String(i).padStart(3, '0')}.md`), `# 文件 ${i}\n`);
    await js(`window.__markeasy.setRoot(${JSON.stringify(manyDir)})`);
    await sleep(600);
    const layout = await js(`(() => {
      const sidebar = document.getElementById('sidebar');
      const tree = document.getElementById('tree');
      const bar = document.getElementById('tree-searchbar');
      const sb = sidebar.getBoundingClientRect();
      const tb = tree.getBoundingClientRect();
      const bb = bar.getBoundingClientRect();
      return {
        rows: document.querySelectorAll('#tree .tree-row').length,
        barAtBottom: Math.abs(bb.bottom - sb.bottom) < 2,
        barBelowTree: bb.top >= tb.bottom - 1,
        treeScrollable: tree.scrollHeight > tree.clientHeight,
        sidebarOverflow: sidebar.scrollHeight > sidebar.clientHeight + 1,
        barHeight: Math.round(bb.height)
      };
    })()`);
    check('大量文件时搜索框仍固定在侧边栏底部', layout.rows >= 300 && layout.barAtBottom && layout.barBelowTree, JSON.stringify(layout));
    check('大量文件时文件列表独立滚动、侧边栏不破版', layout.treeScrollable && !layout.sidebarOverflow, JSON.stringify(layout));

    await js(`document.getElementById('tree').scrollTop = 5000`);
    await sleep(120);
    const afterScroll = await js(`(() => {
      const sb = document.getElementById('sidebar').getBoundingClientRect();
      const bb = document.getElementById('tree-searchbar').getBoundingClientRect();
      return { scrollTop: document.getElementById('tree').scrollTop, stillBottom: Math.abs(bb.bottom - sb.bottom) < 2 };
    })()`);
    check('滚动文件列表后搜索框仍常驻底部', afterScroll.scrollTop > 0 && afterScroll.stillBottom, JSON.stringify(afterScroll));

    // 恢复默认，便于后续模块不受影响
    await js(`window.__markeasy.resetSettings({ viewMode: 'split', settingsTab: 'appearance', sidebarVisible: true })`);
    await sleep(200);
  }
};
