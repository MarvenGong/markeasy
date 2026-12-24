'use strict';

/** 核对清单：预览勾选写回源码 + 圆形样式 */
module.exports = {
  id: 'task-list',
  title: '核对清单预览勾选写回与圆形样式',
  covers: [
    'src/renderer/js/task-list.js',
    'src/renderer/js/preview.js',
    'src/renderer/js/md-toolbar.js',
    'src/renderer/js/editor.js',
    'src/renderer/js/app.js',
    'src/renderer/index.html',
    'src/renderer/styles/markdown.css',
    'src/renderer/styles/app.css'
  ],

  async run(t) {
    const { win, js, check, sleep, root, fs, path } = t;
    await t.useRoot();

    const md = path.join(root, '核对清单.md');
    const initial = [
      '---',
      'title: 示例',
      '---',
      '',
      '# 核对清单',
      '',
      '- [ ] 第一项',
      '- [x] 已完成项',
      '  - [ ] 嵌套子项',
      '1. [ ] 有序任务',
      '> - [ ] 引用中的任务',
      '',
      '```markdown',
      '- [ ] 代码块里的示例',
      '- [x] 不会被勾选',
      '```',
      '',
      '普通段落 <input type="checkbox" disabled> 原生复选框',
      ''
    ].join('\n');
    fs.writeFileSync(md, initial);
    await js(`window.__markeasy.openFile(${JSON.stringify(md)})`);
    await sleep(500);

    const snap = () =>
      js(`(() => {
        const boxes = Array.from(document.querySelectorAll('#preview input[type="checkbox"]'));
        const tasks = boxes.filter(c => c.hasAttribute('data-md-task'));
        const first = tasks[0];
        const cs = first ? getComputedStyle(first) : null;
        return {
          source: window.__markeasy.editor.getValue(),
          parsed: ME.taskList.parse(window.__markeasy.editor.getValue()).map(i => [i.line, i.checked, i.start]),
          ids: tasks.map(c => Number(c.dataset.mdTask)),
          checked: tasks.map(c => c.checked),
          disabled: tasks.map(c => c.disabled),
          rawDisabled: boxes.filter(c => !c.hasAttribute('data-md-task')).map(c => c.disabled),
          style: cs ? { radius: cs.borderRadius, appearance: cs.appearance, cursor: cs.cursor, bg: cs.backgroundColor } : null,
          dirty: window.__markeasy.state.dirty
        };
      })()`);

    const clickTask = (index) =>
      js(`(() => {
        const box = document.querySelector('#preview input[type="checkbox"][data-md-task="${index}"]');
        if (!box) return 'no-box';
        box.click();
        return 'ok';
      })()`);

    let s = await snap();
    check('源码任务行与预览 checkbox 一一对应，跳过 front matter 与代码块',
      s.parsed.length === 5 && JSON.stringify(s.ids) === '[0,1,2,3,4]' &&
      JSON.stringify(s.checked) === '[false,true,false,false,false]' &&
      JSON.stringify(s.parsed.map((p) => p[0])) === '[6,7,8,9,10]',
      JSON.stringify({ parsed: s.parsed, ids: s.ids, checked: s.checked }));

    check('核对清单可点击，原生 HTML checkbox 仍禁用',
      s.disabled.every((d) => d === false) && s.rawDisabled.length === 1 && s.rawDisabled[0] === true,
      JSON.stringify({ disabled: s.disabled, rawDisabled: s.rawDisabled }));

    check('圆形样式生效（appearance:none + 50% 圆角 + 手型指针）',
      s.style && s.style.radius === '50%' && s.style.appearance === 'none' && s.style.cursor === 'pointer',
      JSON.stringify(s.style));

    // 圆形随预览字号缩放：默认 16px 时至少 20px，字号 20px 时同比放大
    const circleSizes = await js(`(async () => {
      const m = window.__markeasy;
      const box = () => document.querySelector('#preview input[type="checkbox"][data-md-task]');
      const size = () => Math.round(box().getBoundingClientRect().width * 10) / 10;
      const original = m.state.settings.previewFontSize;
      const normal = size();
      await m.resetSettings({ previewFontSize: 20 });
      await new Promise(r => setTimeout(r, 120));
      const large = size();
      await m.resetSettings({ previewFontSize: original });
      await new Promise(r => setTimeout(r, 120));
      return { normal, large, restored: size() };
    })()`);
    check('圆形勾选框随预览字号放大（默认 ≥ 20px，20px 字号时更大）',
      circleSizes.normal >= 20 && circleSizes.large > circleSizes.normal + 3 && circleSizes.restored === circleSizes.normal,
      JSON.stringify(circleSizes));

    const align = await js(`(() => {
      return Array.from(document.querySelectorAll('#preview input[type="checkbox"][data-md-task]')).map((c) => {
        const li = c.closest('li');
        const cb = c.getBoundingClientRect(), lb = li.getBoundingClientRect();
        return {
          checked: c.checked,
          offset: Math.round((cb.top + cb.height / 2 - lb.top) * 10) / 10,
          afterPos: getComputedStyle(c, '::after').position
        };
      });
    })()`);
    const offsets = align.map((a) => a.offset);
    check('勾选与未勾选时圆圈垂直位置一致（对勾绝对定位不改变基线）',
      Math.max(...offsets) - Math.min(...offsets) <= 0.5 &&
      align.filter((a) => a.checked).every((a) => a.afterPos === 'absolute'),
      JSON.stringify(align));

    let r = await clickTask(0);
    await sleep(400);
    s = await snap();
    check('点击未完成任务 → 写回 [x] 且勾选状态同步',
      r === 'ok' && s.source.includes('- [x] 第一项') && s.checked[0] === true && s.dirty === true,
      r + ' ' + JSON.stringify({ checked: s.checked, dirty: s.dirty }));

    r = await clickTask(0);
    await sleep(400);
    s = await snap();
    check('再次点击已完成任务 → 取消勾选写回 [ ]',
      r === 'ok' && s.source.includes('- [ ] 第一项') && s.checked[0] === false,
      r + ' ' + JSON.stringify(s.checked));

    r = await clickTask(2);
    await sleep(400);
    s = await snap();
    check('嵌套子任务写回正确，不影响父级与相邻任务',
      r === 'ok' && s.source.includes('  - [x] 嵌套子项') && s.source.includes('- [ ] 第一项') &&
      s.checked[2] === true && s.parsed.length === 5,
      JSON.stringify(s.checked));

    r = await clickTask(3);
    await sleep(400);
    s = await snap();
    check('有序列表任务写回正确',
      r === 'ok' && s.source.includes('1. [x] 有序任务') && s.checked[3] === true,
      JSON.stringify(s.checked));

    r = await clickTask(4);
    await sleep(400);
    s = await snap();
    check('引用块内任务写回正确',
      r === 'ok' && s.source.includes('> - [x] 引用中的任务') && s.checked[4] === true,
      JSON.stringify(s.checked));

    check('代码块中的任务示例保持原样',
      s.source.includes('- [ ] 代码块里的示例') && s.source.includes('- [x] 不会被勾选') && s.parsed.length === 5,
      JSON.stringify(s.parsed));

    // 撤销：CodeMirror 撤销历史应包含勾选写回
    await js(`window.__markeasy.editor.exec('undo')`);
    await sleep(400);
    s = await snap();
    check('撤销可还原上一次勾选写回并同步预览',
      s.source.includes('> - [ ] 引用中的任务') && s.checked[4] === false,
      JSON.stringify(s.checked));

    // 仅预览模式仍可勾选写回
    await js(`window.__markeasy.onMenuAction('view-mode', 'preview')`);
    await sleep(400);
    r = await clickTask(1);
    await sleep(400);
    s = await snap();
    check('仅预览模式下勾选也会写回源码',
      r === 'ok' && s.source.includes('- [ ] 已完成项') && s.checked[1] === false,
      JSON.stringify(s.checked));

    const theme = await js(`(() => {
      const cs = getComputedStyle(document.documentElement);
      return { ring: cs.getPropertyValue('--task-ring').trim(), checked: cs.getPropertyValue('--task-checked').trim() };
    })()`);
    check('主题变量提供圆形描边与橙色选中色', !!theme.ring && !!theme.checked, JSON.stringify(theme));

    // 保存后磁盘内容包含写回的检查状态
    await clickTask(1);
    await sleep(400);
    await js(`window.__markeasy.save()`);
    await sleep(300);
    const disk = fs.readFileSync(md, 'utf8');
    check('保存后磁盘文件包含勾选写回结果',
      disk.includes('- [x] 已完成项') && disk.includes('> - [ ] 引用中的任务') && disk.includes('- [ ] 代码块里的示例'),
      JSON.stringify(disk.split('\n').filter((l) => l.includes('[ '))));

    await js(`window.__markeasy.onMenuAction('view-mode', 'split')`);
    await sleep(200);
  }
};
