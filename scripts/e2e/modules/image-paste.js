'use strict';

/** 粘贴截图：转存 assets、相对路径、自动保存 */
module.exports = {
  id: 'image-paste',
  title: '粘贴截图：转存 assets、相对路径、自动保存',
  /** 改动这些文件时会自动运行本模块（npm run test:e2e） */
  covers: ['src/renderer/js/editor.js', 'src/main/fsService.js'],

  async run(t) {
    const { win, js, check, sleep, root, fs, path, writeClip, makePng } = t;
    const dir = path.join(root, '笔记', '2026');
    fs.mkdirSync(dir, { recursive: true });
    const created = path.join(dir, '测试文档.md');
    fs.writeFileSync(created, '');
    await t.useRoot();
    await js(`window.__markeasy.openFile(${JSON.stringify(created)})`);
    await sleep(300);

    // 方式一：真实系统剪贴板 + 菜单粘贴
    await writeClip({ image: makePng() });
    await js(`(() => { const ed = window.__markeasy.editor; ed.cm.focus(); ed.cm.setCursor(ed.cm.lineCount(), 0); })()`);
    win.webContents.paste();
    await sleep(800);
    let content = await js(`window.__markeasy.editor.getValue()`);
    let m = content.match(/!\[[^\]]*\]\((assets\/[^)]+\.png)\)/);
    check('系统剪贴板粘贴截图 → 插入相对路径', !!m, m ? m[0] : content.slice(-120));
    if (m) {
      const abs = path.join(dir, decodeURIComponent(m[1]));
      check('图片保存在 md 同级 assets 目录', fs.existsSync(abs) && fs.statSync(abs).size > 0, abs);
    }

    // 方式二：构造 ClipboardEvent（模拟浏览器复制的图片）
    const pngB64 = makePng().toPNG().toString('base64');
    await js(`(async () => {
      const bytes = Uint8Array.from(atob('${pngB64}'), c => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
      const ta = document.querySelector('.CodeMirror textarea');
      ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    })()`);
    await sleep(800);
    content = await js(`window.__markeasy.editor.getValue()`);
    const all = content.match(/!\[[^\]]*\]\(assets\/[^)]+\)/g) || [];
    check('ClipboardEvent 粘贴图片', all.length >= 2, `共 ${all.length} 处图片引用`);

    await sleep(1500); // 等待自动保存 + 预览渲染
    const disk = fs.readFileSync(created, 'utf8');
    check('自动保存写入磁盘', disk === content);

    const imgInfo = await js(`Array.from(document.querySelectorAll('#preview img')).map(i => ({ src: i.src, w: i.naturalWidth }))`);
    check('预览中图片按相对路径解析并成功加载', imgInfo.length >= 2 && imgInfo.every((i) => i.src.startsWith('file://') && i.w > 0), JSON.stringify(imgInfo[0] || {}));
  }
};
