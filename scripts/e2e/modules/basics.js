'use strict';

/** 基础：字号设置、代码高亮、CRLF 换行符保留 */
module.exports = {
  id: 'basics',
  title: '基础：字号设置、代码高亮、CRLF 换行符保留',
  /** 改动这些文件时会自动运行本模块（npm run test:e2e） */
  covers: ['src/main/settings.js', 'src/renderer/js/settings.js', 'src/renderer/js/util.js'],

  async run(t) {
    const { win, js, check, sleep, root, fs, path } = t;
    fs.writeFileSync(path.join(root, 'README.md'), '# 根目录\n\n```js\nconst a = 1;\n```\n');
    await t.useRoot();

    // 设置：字号
    await js(`window.api.settings.set({ editorFontSize: 20, previewFontSize: 18 }).then(s => { window.__markeasy.state.settings = s; })`);
    await js(`window.__markeasy.onMenuAction('font-size', 0)`); // 重置为 15
    await sleep(200);
    const fz = await js(`getComputedStyle(document.querySelector('.CodeMirror')).fontSize`);
    check('设置：编辑器字号生效', fz === '15px', fz);
    await js(`window.__markeasy.onMenuAction('font-size', 3)`);
    await sleep(200);
    const fz2 = await js(`getComputedStyle(document.querySelector('.CodeMirror')).fontSize`);
    check('设置：字号增大生效', fz2 === '18px', fz2);

    // 预览：代码高亮
    await js(`window.__markeasy.openFile(${JSON.stringify(path.join(root, 'README.md'))})`);
    await sleep(400);
    const hl = await js(`!!document.querySelector('#preview pre code.hljs .hljs-keyword')`);
    check('预览：代码块语法高亮', hl);

    // Windows 风格 CRLF 文件：打开不算修改，保存后保持 CRLF
    const crlfFile = path.join(root, 'windows.md');
    fs.writeFileSync(crlfFile, '# Win\r\n\r\n第一行\r\n');
    await js(`window.__markeasy.openFile(${JSON.stringify(crlfFile)})`);
    await sleep(300);
    const crlfDirty = await js(`window.__markeasy.state.dirty`);
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.replaceRange('第二行\\n', { line: cm.lastLine(), ch: 0 }); })()`);
    await js(`window.__markeasy.save()`);
    await sleep(300);
    const crlfDisk = fs.readFileSync(crlfFile, 'utf8');
    check('CRLF 文件打开后不显示为已修改', crlfDirty === false);
    check('CRLF 文件保存后保持 CRLF 换行', crlfDisk === '# Win\r\n\r\n第一行\r\n第二行\r\n', JSON.stringify(crlfDisk));
  }
};
