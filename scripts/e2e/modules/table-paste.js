'use strict';

/** 表格粘贴：Excel / 在线表格 / TSV 转 Markdown */
module.exports = {
  id: 'table-paste',
  title: '表格粘贴：Excel / 在线表格 / TSV 转 Markdown',
  /** 改动这些文件时会自动运行本模块（npm run test:e2e） */
  covers: ['src/renderer/js/table-paste.js', 'src/renderer/js/editor.js'],

  async run(t) {
    const { win, js, check, sleep, root, fs, path, writeClip, makePng } = t;
    const md = path.join(root, '表格.md');
    fs.writeFileSync(md, '');
    await t.useRoot();
    await js(`window.__markeasy.openFile(${JSON.stringify(md)})`);
    await sleep(300);

    /* ---------------- 表格粘贴 ---------------- */
    const pasteInto = async (initial, data) => {
      await js(`(() => { const cm = window.__markeasy.editor.cm; cm.setValue(${JSON.stringify(initial)}); cm.focus(); cm.setCursor(cm.lineCount(), 0); })()`);
      await writeClip(data);
      win.webContents.paste();
      await sleep(400);
      return js(`window.__markeasy.editor.getValue()`);
    };

    // Excel 桌面端风格：HTML + 带引号的 TSV + 附带截图
    const excelHtml =
      `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style>.xl65{mso-number-format:General}</style></head><body>` +
      `<!--StartFragment--><table border=0 cellpadding=0 cellspacing=0 width=300>\r\n` +
      ` <tr height=20>\r\n  <td height=20 class=xl65 width=87>姓名</td>\r\n  <td class=xl65 width=87>部门</td>\r\n  <td class=xl65>备注</td>\r\n </tr>\r\n` +
      ` <tr height=40>\r\n  <td height=40>张三</td>\r\n  <td>云发票</td>\r\n  <td>第一行<br style='mso-data-placement:same-cell;'>第二行</td>\r\n </tr>\r\n` +
      ` <tr height=20>\r\n  <td height=20>李四</td>\r\n  <td>A|B</td>\r\n  <td align=right>100</td>\r\n </tr>\r\n` +
      `<!--EndFragment--></table></body></html>`;
    const excelText = '姓名\t部门\t备注\r\n张三\t云发票\t"第一行\n第二行"\r\n李四\tA|B\t100\r\n';
    let v = await pasteInto('前文', { html: excelHtml, text: excelText, image: makePng() });
    const expectTable = ['| 姓名 | 部门   | 备注               |', '| ---- | ------ | -----------------: |', '| 张三 | 云发票 | 第一行<br>第二行 |', '| 李四 | A\\|B   | 100                |'];
    check('Excel 表格（含截图）粘贴为 Markdown 表格而非图片', v.includes('| 姓名 |') && !v.includes('!['), JSON.stringify(v));
    check('表格前自动补空行、单元格换行转 <br>、竖线转义', v.startsWith('前文\n\n| 姓名') && v.includes('第一行<br>第二行') && v.includes('A\\|B'), JSON.stringify(v));
    console.log('       实际输出:\n' + v.split('\n').map((l) => '       ' + l).join('\n'));
    void expectTable;

    await sleep(300);
    const tbl = await js(`(() => { const t = document.querySelector('#preview table'); return t ? { rows: t.rows.length, cols: t.rows[0].cells.length, br: !!t.querySelector('td br') } : null; })()`);
    check('预览渲染为 HTML 表格', tbl && tbl.rows === 3 && tbl.cols === 3 && tbl.br, JSON.stringify(tbl));

    // 在线表格风格：带合并单元格的 HTML，TSV 尺寸不一致
    const webHtml =
      `<meta charset="utf-8"><table><thead><tr><th colspan="2">季度</th><th>金额</th></tr></thead>` +
      `<tbody><tr><td><div>Q1</div></td><td><span>一月</span></td><td style="text-align:right">1,200</td></tr>` +
      `<tr><td>Q2</td><td>四月</td><td style="text-align:right">3,400</td></tr></tbody></table>`;
    v = await pasteInto('', { html: webHtml, text: '季度\t金额\nQ1\t一月\t1,200\nQ2\t四月\t3,400' });
    check('合并单元格表格展开、右对齐保留', /\| 季度 \|\s+\| 金额\s+\|/.test(v) && /-+: \|/.test(v) && v.includes('| Q2 '), JSON.stringify(v));

    // 只有纯文本 TSV
    v = await pasteInto('', { text: 'a\tb\tc\n1\t2\t3\n' });
    check('纯 TSV 文本粘贴为表格', v.startsWith('| a   | b   | c   |\n| --- | --- | --- |\n| 1   | 2   | 3   |'), JSON.stringify(v));

    // 单个单元格：纯文本，不插图片
    v = await pasteInto('x', { html: '<table><tr><td>单元格</td></tr></table>', text: '单元格\n', image: makePng() });
    check('单个单元格按纯文本粘贴', v === 'x单元格', JSON.stringify(v));

    // 普通网页内容（表格只占一小部分）不转换
    v = await pasteInto('', { html: '<p>' + '这是一段很长的正文内容。'.repeat(10) + '</p><table><tr><td>1</td><td>2</td></tr></table>', text: '正文\n1\t2' });
    check('表格只占一小部分的网页内容不做转换', !v.includes('| ---'), JSON.stringify(v.slice(0, 40)));

    // 代码块内不转换
    v = await pasteInto('```\n', { text: 'a\tb\n1\t2' });
    check('代码块内粘贴保持原样', v === '```\na\tb\n1\t2', JSON.stringify(v));

    // ⇧⌘V 粘贴为纯文本
    await js(`(() => { const cm = window.__markeasy.editor.cm; cm.setValue(''); cm.focus(); })()`);
    await writeClip({ html: excelHtml, text: 'a\tb\n1\t2' });
    await js(`window.__markeasy.onMenuAction('paste-plain')`);
    await sleep(200);
    v = await js(`window.__markeasy.editor.getValue()`);
    check('粘贴为纯文本不转换表格', v === 'a\tb\n1\t2', JSON.stringify(v));

    // 关闭设置后不转换
    await js(`window.__markeasy.state.settings.pasteTableAsMarkdown = false`);
    v = await pasteInto('', { text: 'a\tb\n1\t2' });
    check('关闭“粘贴表格转为 Markdown”后按原文粘贴', v === 'a\tb\n1\t2', JSON.stringify(v));
    await js(`window.__markeasy.state.settings.pasteTableAsMarkdown = true`);
  }
};
