'use strict';

/** 拆分视图：预览表格直接编辑 + 中间分隔线拖动 */
module.exports = {
  id: 'table-edit',
  title: '预览表格直接编辑与拆分线拖动',
  covers: [
    'src/renderer/js/table-edit.js',
    'src/renderer/js/preview.js',
    'src/renderer/styles/markdown.css',
    'src/renderer/styles/app.css',
    'src/main/settings.js'
  ],

  async run(t) {
    const { win, js, check, sleep, root, fs, path } = t;
    await t.useRoot();
    const md = path.join(root, '表格编辑.md');
    fs.writeFileSync(
      md,
      '# 表格编辑\n\n| 名称 | 数量 | 备注 |\n| --- | ---: | :---: |\n| 苹果 | 3 | 红色 |\n| 香蕉 | 5 | 黄色 |\n\n普通段落\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n'
    );
    await js(`window.__markeasy.openFile(${JSON.stringify(md)})`);
    await js(`window.__markeasy.onMenuAction('view-mode', 'split')`);
    await sleep(600);

    const shape = () =>
      js(`(() => {
        const m = window.__markeasy;
        const blocks = ME.tableEdit.parse(m.editor.getValue());
        const tables = Array.from(document.querySelectorAll('#preview table[data-md-table]'));
        return {
          blocks: blocks.map(b => [b.rows.length, b.cols]),
          dom: tables.map(tb => [tb.rows.length, tb.rows[0].cells.length]),
          editable: tables.filter(tb => tb.dataset.tableEditable === '1').length,
          contentEditable: document.querySelectorAll('#preview table td[contenteditable="true"]').length
        };
      })()`);

    let s = await shape();
    check('预览表格与源码表格一一对应，拆分视图可直接编辑', JSON.stringify(s.blocks) === '[[3,3],[2,2]]' && JSON.stringify(s.dom) === '[[3,3],[2,2]]' && s.editable === 2 && s.contentEditable === 8, JSON.stringify(s));

    /** 聚焦第 index 张表的某单元格并点击工具栏动作 */
    const edit = (index, row, col, act, text) =>
      js(`(() => {
        const m = window.__markeasy;
        const table = document.querySelector('#preview table[data-md-table="${index}"]');
        if (!table) return 'no-table';
        const cell = table.rows[${row}] && table.rows[${row}].cells[${col}];
        if (!cell) return 'no-cell';
        cell.focus();
        cell.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        if (${JSON.stringify(text !== undefined)}) {
          cell.innerText = ${JSON.stringify(text === undefined ? '' : text)};
          cell.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (${JSON.stringify(!!act)}) {
          const btn = document.querySelector('.table-edit-bar button[data-act="${act}"]');
          if (!btn || document.querySelector('.table-edit-bar').hidden) return 'no-bar';
          btn.click();
        } else {
          cell.blur();
        }
        return 'ok';
      })()`);

    let r = await edit(0, 1, 0, '', '橘子');
    await sleep(450);
    let content = await js(`window.__markeasy.editor.getValue()`);
    check('直接修改单元格内容 → 写回 Markdown 源码', r === 'ok' && /\|\s*橘子\s*\|/.test(content) && !content.includes('苹果'), r + ' ' + JSON.stringify(content.slice(0, 90)));

    r = await edit(0, 1, 1, 'append-row');
    await sleep(450);
    s = await shape();
    check('末尾增加行', r === 'ok' && s.blocks[0][0] === 4 && s.dom[0][0] === 4, r + ' ' + JSON.stringify(s));

    r = await edit(0, 1, 1, 'row-above');
    await sleep(450);
    s = await shape();
    check('在当前行上方插入行', r === 'ok' && s.blocks[0][0] === 5, r + ' ' + JSON.stringify(s));

    r = await edit(0, 2, 1, 'row-below');
    await sleep(450);
    s = await shape();
    check('在当前行下方插入行', r === 'ok' && s.blocks[0][0] === 6, r + ' ' + JSON.stringify(s));

    r = await edit(0, 1, 1, 'append-col');
    await sleep(450);
    s = await shape();
    check('末尾增加列', r === 'ok' && s.blocks[0][1] === 4 && s.dom[0][1] === 4, r + ' ' + JSON.stringify(s));

    r = await edit(0, 1, 1, 'col-left');
    await sleep(450);
    s = await shape();
    check('在当前列左侧插入列', r === 'ok' && s.blocks[0][1] === 5, r + ' ' + JSON.stringify(s));

    r = await edit(0, 1, 1, 'col-right');
    await sleep(450);
    s = await shape();
    check('在当前列右侧插入列', r === 'ok' && s.blocks[0][1] === 6, r + ' ' + JSON.stringify(s));

    r = await edit(0, 4, 2, 'delete-row');
    await sleep(450);
    s = await shape();
    check('删除行', r === 'ok' && s.blocks[0][0] === 5, r + ' ' + JSON.stringify(s));

    r = await edit(0, 1, 3, 'delete-col');
    await sleep(450);
    s = await shape();
    check('删除列', r === 'ok' && s.blocks[0][1] === 5, r + ' ' + JSON.stringify(s));

    content = await js(`window.__markeasy.editor.getValue()`);
    check('编辑只影响目标表格，第二张表保持原样', content.includes('| 1 | 2 |') && content.split('\n').filter((l) => l.startsWith('| ---')).length >= 2, JSON.stringify(content.slice(-60)));

    // 仅预览模式下不允许编辑
    await js(`window.__markeasy.onMenuAction('view-mode', 'preview')`);
    await sleep(400);
    s = await shape();
    check('仅预览模式下表格不可编辑', s.editable === 0 && s.contentEditable === 0, JSON.stringify(s));
    await js(`window.__markeasy.onMenuAction('view-mode', 'split')`);
    await sleep(400);

    /* ---------------- 中间分隔线拖动 ---------------- */
    const panes = () =>
      js(`(() => { const e = document.getElementById('editor-pane').getBoundingClientRect(); const p = document.getElementById('preview-pane').getBoundingClientRect(); return [Math.round(e.width), Math.round(p.width), window.__markeasy.state.settings.splitRatio]; })()`);
    const before = await panes();
    const drag = await js(`(() => {
      const h = document.getElementById('pane-divider');
      const r = h.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + 30;
      h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
      for (let i = 1; i <= 5; i++) document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x + 120 * i / 5, clientY: y }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x + 120, clientY: y }));
      return 'ok';
    })()`);
    await sleep(400);
    const after = await panes();
    check('拖动分隔线调整宽度比例', drag === 'ok' && after[0] > before[0] + 80 && after[1] < before[1] - 80 && after[2] > 0.55, JSON.stringify({ before, after }));

    await js(`document.getElementById('pane-divider').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))`);
    await sleep(500);
    const reset = await panes();
    const saved = await js(`(async () => (await window.api.settings.get()).splitRatio)()`);
    check('双击分隔线复位并持久化', Math.abs(reset[2] - 0.5) < 0.001 && Math.abs(saved - 0.5) < 0.001 && Math.abs(reset[0] - before[0]) < 4, JSON.stringify({ before, reset, saved }));

    await js(`window.__markeasy.save()`);
    await sleep(300);
    check('表格编辑结果保存到磁盘', fs.readFileSync(md, 'utf8') === content);
  }
};
