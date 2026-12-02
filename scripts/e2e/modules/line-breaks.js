'use strict';

/** 回车即换行（预览） */
module.exports = {
  id: 'line-breaks',
  title: '回车即换行（预览）',
  /** 改动这些文件时会自动运行本模块（npm run test:e2e） */
  covers: ['src/renderer/js/preview.js', 'src/main/settings.js'],

  async run(t) {
    const { win, js, check, sleep, root, fs, path } = t;
    await t.useRoot();

    /* ---------------- 回车即换行 ---------------- */
    const brMd = path.join(root, '换行.md');
    fs.writeFileSync(brMd, '这里只说事实：\n6666\n\n- 列表\n  续行\n\n```\nc1\nc2\n```\n');
    await js(`window.__markeasy.openFile(${JSON.stringify(brMd)})`);
    await sleep(500);
    const brInfo = () => js(`({ p: document.querySelector('#preview p').innerHTML, li: document.querySelector('#preview li').innerHTML, code: document.querySelector('#preview pre code').textContent })`);
    const brOn = await brInfo();
    check('默认：单个回车在预览中换行（列表内同样），代码块不受影响', brOn.p === '这里只说事实：<br>6666' && brOn.li === '列表<br>续行' && brOn.code === 'c1\nc2' && !brOn.code.includes('<br'), JSON.stringify(brOn));
    await js(`(async () => { const m = window.__markeasy; const prev = { ...m.state.settings }; m.state.settings = await window.api.settings.set({ previewBreaks: false }); m.preview.applySettings(m.state.settings); })()`);
    await js(`window.__markeasy.onMenuAction('open-settings')`);
    await js(`(() => { document.querySelector('.settings-tab[data-tab="preview"]').click(); const c = document.querySelector('input[name="previewBreaks"]'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(700);
    const brOff = await brInfo();
    await js(`document.getElementById('settings-dialog').close()`);
    check('在设置中关闭「回车即换行」→ 预览立即按 Markdown 标准合并为一段', !brOff.p.includes('<br>') && brOff.p.includes('6666') && (await js(`window.api.settings.get().then(s => s.previewBreaks)`)) === false, JSON.stringify(brOff));
    await js(`window.api.settings.set({ previewBreaks: true }).then(s => { const m = window.__markeasy; m.state.settings = s; m.preview.applySettings(s); })`);
    await js(`window.__markeasy.closeTab(${JSON.stringify(brMd)})`);
    await sleep(300);
  }
};
