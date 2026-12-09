'use strict';

/** 文件树拖放移动：附件跟随、共用附件保留、同名改名、目录移动与防循环 */
module.exports = {
  id: 'file-move',
  title: '拖放移动：附件跟随、共用保留、同名改名',
  /** 改动这些文件会自动运行本模块 */
  covers: [
    'src/main/moveService.js',
    'src/main/main.js',
    'src/preload/preload.js',
    'src/renderer/js/tree.js',
    'src/renderer/js/app.js',
    'src/renderer/styles/app.css'
  ],

  async run(t) {
    const { js, check, sleep, root, fs, path } = t;
    const at = (...parts) => path.join(root, ...parts);

    // 准备：一个文档引用独占附件与共用附件，另一个文档也引用同一个共用附件
    fs.mkdirSync(at('文档', 'assets'), { recursive: true });
    fs.mkdirSync(at('共用'), { recursive: true });
    fs.mkdirSync(at('目标'), { recursive: true });
    fs.writeFileSync(at('文档', 'assets', 'pic.png'), 'PNG');
    fs.writeFileSync(at('文档', 'assets', 'shared.png'), 'SHARED');
    fs.writeFileSync(at('文档', 'a.md'), '# A\n\n![图](assets/pic.png)\n\n![共用](assets/shared.png)\n');
    fs.writeFileSync(at('共用', 'b.md'), '# B\n\n![共用](../文档/assets/shared.png)\n');
    await t.useRoot();

    // 测试框架默认把确认弹窗 mock 成「取消」，这里改为「移动」
    await js(`(() => { window.__origAskFileMove = ME.ask; ME.ask = async () => 0; return 0; })()`);
    const move = async (src, dir, isDir = false) => {
      await js(`window.__markeasy.moveItem(${JSON.stringify(src)}, ${JSON.stringify(dir)}, ${isDir})`);
      await sleep(200);
    };

    /* ---------- 1. 树内真实拖拽事件触发移动 ---------- */
    fs.writeFileSync(at('文档', 'drag.md'), '# drag\n');
    await js(`window.__markeasy.tree.expand(${JSON.stringify(at('文档'))})`); // 懒加载树需先展开
    await js(`window.__markeasy.tree.refresh()`);
    await sleep(200);
    const dragResult = await js(`(() => {
      const tree = window.__markeasy.tree;
      const srcRow = tree.findRow(${JSON.stringify(at('文档', 'drag.md'))});
      const dstRow = tree.findRow(${JSON.stringify(at('目标'))});
      if (!srcRow || !dstRow) return { err: 'row-not-found' };
      const dt = new DataTransfer();
      srcRow.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      dstRow.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dstRow.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      srcRow.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
      return { ok: true };
    })()`);
    await sleep(300);
    check('树内拖放事件可触发移动', dragResult.ok && fs.existsSync(at('目标', 'drag.md')) && !fs.existsSync(at('文档', 'drag.md')), JSON.stringify(dragResult));

    /* ---------- 2. 文件移动 + 附件跟随 + 共用附件保留 ---------- */
    await move(at('文档', 'a.md'), at('目标'));
    check('Markdown 移动到目标目录', fs.existsSync(at('目标', 'a.md')) && !fs.existsSync(at('文档', 'a.md')));
    check('独占附件随文档移动到新 assets', fs.existsSync(at('目标', 'assets', 'pic.png')) && !fs.existsSync(at('文档', 'assets', 'pic.png')));
    check('被其它文档共用的附件保留在原处', fs.existsSync(at('文档', 'assets', 'shared.png')) && !fs.existsSync(at('目标', 'assets', 'shared.png')));
    const movedMd = decodeURIComponent(fs.readFileSync(at('目标', 'a.md'), 'utf8'));
    check('移动后附件引用仍然有效', movedMd.includes('![图](assets/pic.png)') && movedMd.includes('![共用](../文档/assets/shared.png)'), movedMd.replace(/\n/g, ' | '));
    check('引用共用附件的其它文档不受影响', fs.readFileSync(at('共用', 'b.md'), 'utf8').includes('../文档/assets/shared.png'));

    /* ---------- 3. 同名冲突自动改名 ---------- */
    fs.writeFileSync(at('目标', 'a.md'), '已有内容');
    fs.writeFileSync(at('文档', 'a.md'), '# A3\n\n![图](assets/pic3.png)\n');
    fs.writeFileSync(at('文档', 'assets', 'pic3.png'), 'PNG3');
    await sleep(350);
    await move(at('文档', 'a.md'), at('目标'));
    check('目标同名时改为 -1 文件名且不覆盖原文件', fs.existsSync(at('目标', 'a-1.md')) && fs.readFileSync(at('目标', 'a.md'), 'utf8') === '已有内容', JSON.stringify(fs.readdirSync(at('目标'))));
    check('改名后附件仍正确跟随', fs.existsSync(at('目标', 'assets', 'pic3.png')));

    /* ---------- 4. 目录整体移动与防循环 ---------- */
    await move(at('共用'), at('目标'), true);
    check('目录整体移动（含内部文档）', fs.existsSync(at('目标', '共用', 'b.md')) && !fs.existsSync(at('共用')));
    const countBefore = fs.readdirSync(at('目标')).length;
    await js(`window.__markeasy.moveItem(${JSON.stringify(at('目标', '共用'))}, ${JSON.stringify(at('目标', '共用'))}, true)`);
    await sleep(150);
    check('拒绝把目录移动到自身', fs.readdirSync(at('目标')).length === countBefore);

    /* ---------- 5. 取消确认不执行 ---------- */
    await js(`(() => { ME.ask = async () => 1; return 0; })()`);
    fs.writeFileSync(at('目标', 'cancel.md'), '# cancel\n');
    await sleep(300);
    await move(at('目标', 'cancel.md'), at('文档'));
    check('取消确认后文件不移动', fs.existsSync(at('目标', 'cancel.md')) && !fs.existsSync(at('文档', 'cancel.md')));

    /* ---------- 6. 打开中的文档移动后标签路径同步 ---------- */
    await js(`(() => { ME.ask = async () => 0; return 0; })()`);
    fs.writeFileSync(at('文档', 'open.md'), '# open\n');
    await sleep(300);
    await js(`window.__markeasy.openFile(${JSON.stringify(at('文档', 'open.md'))})`);
    await sleep(250);
    await move(at('文档', 'open.md'), at('目标'));
    const activeFile = await js(`window.__markeasy.state.file`);
    check('打开的文档移动后标签路径同步', activeFile === at('目标', 'open.md'), activeFile);

    await js(`(() => { ME.ask = window.__origAskFileMove; return 0; })()`);
  }
};
