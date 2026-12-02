'use strict';

/** 文件树：目录展开、新建文件、文件监听 */
module.exports = {
  id: 'tree',
  title: '文件树：目录展开、新建文件、文件监听',
  /** 改动这些文件时会自动运行本模块（npm run test:e2e） */
  covers: ['src/renderer/js/tree.js', 'src/main/fsService.js'],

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
  }
};
