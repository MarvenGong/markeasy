/* 应用主控制器 */
(function () {
  'use strict';

  const ME = window.ME;
  const { path, debounce, isMarkdown } = ME;
  const api = window.api;

  const $ = (id) => document.getElementById(id);

  /**
   * 每个标签页：{ id, file, doc(CodeMirror.Doc), saved(磁盘内容，换行统一为 \n), eol(原换行风格),
   *              dirty, missing(文件已被移动或删除), previewRatio, saving, autoTimer }
   * state.file / saved / eol / dirty 是当前标签页对应字段的快捷访问（见下方 defineProperty）
   */
  const state = {
    settings: null,
    root: null,
    tabs: [],
    activeId: null,
    closed: [] // 最近关闭的文件，用于「重新打开关闭的标签页」
  };
  let tabSeq = 0;

  let tree, editor, preview, settingsPanel, viewer, tabBar, mdToolbar;

  /* ================================================================ 图片 / 其它文件 */

  /** 用系统默认应用打开本地文件（图片默认用“预览”） */
  async function openExternal(p) {
    if (window.__markeasy.dryRunExternal) {
      window.__markeasy.lastExternal = p; // 自动化测试用，不真的拉起外部应用
      return;
    }
    try {
      await api.fs.openPath(p);
    } catch (err) {
      ME.toast('无法打开：' + err.message, 'error');
    }
  }

  /** 应用内预览图片，可用 ← → 浏览同目录下的其它图片 */
  function previewImage(p) {
    const siblings = (tree.children.get(path.dirname(p)) || []).filter((it) => it.kind === 'image');
    const idx = siblings.findIndex((it) => it.path === p);
    if (idx < 0) viewer.open([{ path: p }], 0);
    else viewer.open(siblings.map((it) => ({ path: it.path })), idx);
  }

  /* ================================================================ 设置 */

  async function updateSettings(patch) {
    const prev = state.settings;
    state.settings = await api.settings.set(patch);
    applySettings(prev);
  }

  // 界面状态（侧边栏宽度、展开目录、上次文件等）合并后延迟写盘
  const persistUiState = (() => {
    let pending = {};
    const flush = debounce(() => {
      const patch = pending;
      pending = {};
      api.settings.set(patch).then((s) => {
        // 只同步这批字段，避免覆盖期间的本地修改
        for (const k of Object.keys(patch)) state.settings[k] = s[k];
      });
    }, 400);
    return (patch) => {
      Object.assign(pending, patch);
      Object.assign(state.settings, patch);
      flush();
    };
  })();

  /** 清空文件树搜索框界面（树内部状态由 tree.setRoot / clearSearch 负责） */
  function clearTreeSearchUI() {
    const input = $('tree-search-input');
    if (input) input.value = '';
  }

  /** 文件树搜索框（侧边栏底部）；输入框内原生 × 会触发 input / search，自动恢复目录树 */
  function initTreeSearch() {
    const input = $('tree-search-input');
    const run = debounce(() => tree.search(input.value), 150);
    input.addEventListener('input', run);
    input.addEventListener('search', () => {
      run.cancel();
      tree.search(input.value);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (input.value) {
          input.value = '';
          tree.clearSearch();
        } else input.blur();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        run.cancel();
        tree.search(input.value);
      }
    });
  }

  /** 文件树排序列头：名称 / 创建日期，再点一次切换升降序 */
  function treeSortGroup(mode) {
    return String(mode || '').startsWith('name') ? 'name' : 'ctime';
  }

  function applyTreeSortUI() {
    const mode = state.settings.treeSort || 'ctimeDesc';
    const group = treeSortGroup(mode);
    const desc = mode.endsWith('Desc');
    const label = group === 'name' ? '名称' : '创建日期';
    document.querySelectorAll('#tree-sortbar .tree-sort-btn').forEach((btn) => {
      const active = btn.dataset.sort === group;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.querySelector('.tree-sort-arrow').textContent = active ? (desc ? '↓' : '↑') : '';
      btn.title = active
        ? `当前按${label}${desc ? '降序' : '升序'}，点击切换为${desc ? '升序' : '降序'}`
        : `按${label}排序`;
    });
  }

  function onTreeSortClick(e) {
    const btn = e.target.closest('.tree-sort-btn');
    if (!btn) return;
    const group = btn.dataset.sort;
    if (group !== 'name' && group !== 'ctime') return;
    const cur = state.settings.treeSort || 'ctimeDesc';
    const next =
      treeSortGroup(cur) === group
        ? cur.endsWith('Desc')
          ? `${group}Asc`
          : `${group}Desc`
        : group === 'name'
          ? 'nameAsc'
          : 'ctimeDesc';
    updateSettings({ treeSort: next });
  }

  function applySettings(prev = {}) {
    const s = state.settings;
    editor.applySettings(s);
    preview.applySettings(s);
    applyTreeSortUI();
    applyViewMode(s.viewMode);
    $('md-toolbar').hidden = s.showFormatToolbar === false;
    if (prev.showFormatToolbar !== undefined && prev.showFormatToolbar !== s.showFormatToolbar) requestAnimationFrame(() => editor.refresh());
    applySidebar(s.sidebarVisible, s.sidebarWidth);
    if (
      (prev.showHiddenFiles !== undefined && (prev.showHiddenFiles !== s.showHiddenFiles || prev.showAllFiles !== s.showAllFiles)) ||
      (prev.treeSort !== undefined && prev.treeSort !== s.treeSort)
    ) {
      tree.refresh();
    }
    if (prev.previewBreaks !== undefined && prev.previewBreaks !== s.previewBreaks && state.file) renderPreview.flush();
    if (prev.imageFolder !== undefined && prev.imageFolder !== s.imageFolder) {
      ME.toast(`新粘贴的图片将保存到 “${s.imageFolder}/” 目录`, 'info');
    }
    $('tip-paste').innerHTML = `${ME.platform.kbd('Mod+V')} 直接粘贴截图，图片自动存入 ${ME.escapeHtml(s.imageFolder)} 目录`;
  }

  /* ================================================================ 布局 */

  function applyViewMode(mode) {
    const ws = $('workspace');
    ws.classList.remove('mode-edit', 'mode-split', 'mode-preview');
    ws.classList.add('mode-' + mode);
    applySplitRatio(state.settings.splitRatio);
    if (preview) preview.setTableEditing(mode === 'split' && !!state.file);
    document.querySelectorAll('#view-mode button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    if (mode !== 'preview') requestAnimationFrame(() => editor.refresh());
    if (mode !== 'edit' && state.file) renderPreview.flush();
  }

  function setViewMode(mode) {
    state.settings.viewMode = mode;
    applyViewMode(mode);
    persistUiState({ viewMode: mode });
  }

  function applySidebar(visible, width) {
    const app = $('app');
    app.classList.toggle('sidebar-hidden', !visible);
    $('sidebar').style.width = width + 'px';
    requestAnimationFrame(() => editor.refresh());
  }

  function toggleSidebar() {
    const v = !state.settings.sidebarVisible;
    state.settings.sidebarVisible = v;
    applySidebar(v, state.settings.sidebarWidth);
    persistUiState({ sidebarVisible: v });
  }

  function initSidebarResizer() {
    const handle = $('sidebar-resizer');
    let startX = 0;
    let startW = 0;
    const onMove = (e) => {
      const w = Math.max(180, Math.min(520, startW + e.clientX - startX));
      state.settings.sidebarWidth = w;
      $('sidebar').style.width = w + 'px';
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.classList.remove('resizing');
      editor.refresh();
      persistUiState({ sidebarWidth: state.settings.sidebarWidth });
    };
    handle.addEventListener('mousedown', (e) => {
      startX = e.clientX;
      startW = $('sidebar').getBoundingClientRect().width;
      document.body.classList.add('resizing');
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
    handle.addEventListener('dblclick', () => {
      state.settings.sidebarWidth = 260;
      $('sidebar').style.width = '260px';
      persistUiState({ sidebarWidth: 260 });
    });
  }

  /** 拆分视图宽度比例：0.2 ~ 0.8，写入 CSS 变量供 flex 布局使用 */
  function applySplitRatio(ratio) {
    const v = Number(ratio);
    const r = Number.isFinite(v) ? Math.max(0.2, Math.min(0.8, v)) : 0.5;
    $('workspace').style.setProperty('--split-ratio', (r * 100).toFixed(2) + '%');
    return r;
  }

  function initPaneResizer() {
    const handle = $('pane-divider');
    let startX = 0;
    let startRatio = 0.5;
    let min = 0.2;
    let max = 0.8;
    const onMove = (e) => {
      const width = $('workspace').getBoundingClientRect().width || 1;
      const r = Math.max(min, Math.min(max, startRatio + (e.clientX - startX) / width));
      state.settings.splitRatio = r;
      applySplitRatio(r);
      editor.refresh();
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.classList.remove('resizing-panes');
      persistUiState({ splitRatio: state.settings.splitRatio });
    };
    handle.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || state.settings.viewMode !== 'split') return;
      e.preventDefault();
      const ws = $('workspace').getBoundingClientRect();
      startX = e.clientX;
      startRatio = $('editor-pane').getBoundingClientRect().width / (ws.width || 1);
      // 两侧至少各留 220 / 260 像素
      min = Math.max(0.2, Math.min(0.45, 220 / (ws.width || 1)));
      max = Math.min(0.8, Math.max(0.55, 1 - 260 / (ws.width || 1)));
      document.body.classList.add('resizing-panes');
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
    handle.addEventListener('dblclick', () => {
      state.settings.splitRatio = 0.5;
      applySplitRatio(0.5);
      persistUiState({ splitRatio: 0.5 });
      editor.refresh();
    });
  }

  /* ================================================================ 文档状态（多标签页） */

  /** 当前标签页的快捷访问：沿用单文件时代的 state.file / saved / eol / dirty 写法 */
  const active = () => state.tabs.find((t) => t.id === state.activeId) || null;
  const findTab = (file) => (file ? state.tabs.find((t) => path.equals(t.file, file)) : null);
  const tabById = (id) => state.tabs.find((t) => t.id === id) || null;
  for (const key of ['file', 'saved', 'eol', 'dirty']) {
    Object.defineProperty(state, key, {
      enumerable: true,
      get() {
        const t = active();
        return t ? t[key] : key === 'file' ? null : key === 'saved' ? '' : key === 'eol' ? '\n' : false;
      },
      set(v) {
        const t = active();
        if (t) t[key] = v;
      }
    });
  }

  /** 标签标题：同名文件附上所在目录以便区分 */
  function tabLabels() {
    const counts = new Map();
    for (const t of state.tabs) {
      const n = path.basename(t.file);
      counts.set(n, (counts.get(n) || 0) + 1);
    }
    return state.tabs.map((t) => {
      const name = path.basename(t.file);
      let hint = '';
      if (counts.get(name) > 1) {
        const dir = path.dirname(t.file);
        hint = state.root && path.isInside(dir, state.root) && dir !== state.root ? path.relative(state.root, dir) : path.basename(dir);
      }
      return { id: t.id, name, hint, title: t.file, dirty: t.dirty, missing: t.missing };
    });
  }

  function updateDocUI() {
    const name = state.file ? path.basename(state.file) : '';
    $('doc-name').textContent = name;
    $('doc-dirty').classList.toggle('show', state.dirty);
    $('doc-path').textContent = state.file && state.root ? path.relative(state.root, path.dirname(state.file)) : '';
    $('workspace').classList.toggle('has-file', !!state.file);
    if (preview) preview.setTableEditing(state.settings.viewMode === 'split' && !!state.file);
    tabBar.render(tabLabels(), state.activeId);
    mdToolbar.setEnabled(!!state.file);
    const dirtyTabs = state.tabs.filter((t) => t.dirty);
    api.setDocState({
      title: name ? `${name} — MarkEasy` : 'MarkEasy',
      dirty: dirtyTabs.length > 0,
      dirtyNames: dirtyTabs.map((t) => path.basename(t.file)),
      filePath: state.file || ''
    });
    updateWelcome();
  }

  function updateWelcome() {
    const text = $('welcome-text');
    $('welcome-new').style.display = state.root ? '' : 'none';
    $('welcome-open').textContent = state.root ? '打开其他文件夹' : '打开文件夹';
    text.textContent = state.root ? '在左侧选择一个 Markdown 文件，或右键目录新建文件' : '打开一个文件夹，开始编写 Markdown';
  }

  function setSaveStatus(text, cls = '') {
    const el = $('status-save');
    el.textContent = text;
    el.className = 'status-save ' + cls;
  }

  function updateCounts() {
    if (!state.file) {
      $('status-count').textContent = '';
      $('status-pos').textContent = '';
      return;
    }
    const text = editor.getValue();
    $('status-count').textContent = `${ME.countWords(text)} 字 · ${text.length} 字符`;
  }

  const updateCountsLazy = debounce(updateCounts, 300);

  const renderPreview = debounce(() => {
    if (!state.file) return preview.clear();
    if (state.settings.viewMode === 'edit') return;
    preview.render(editor.getValue(), state.file);
  }, 120);

  /** 记住打开的标签页，重启后恢复 */
  function persistTabs() {
    persistUiState({ openFiles: state.tabs.map((t) => t.file), lastFile: state.file });
  }

  /* ================================================================ 文件读写 */

  async function saveTab(tab, { silent = false } = {}) {
    if (!tab) return true;
    if (tab.saving) await tab.saving;
    clearTimeout(tab.autoTimer);
    const file = tab.file;
    const content = tab.doc.getValue();
    if (content === tab.saved && !tab.dirty) return true;
    const isActive = () => tab.id === state.activeId;
    if (isActive()) setSaveStatus('保存中…');
    tab.saving = api.fs
      .writeFile(file, ME.eol.restore(content, tab.eol))
      .then(() => {
        tab.saved = content;
        tab.missing = false;
        tab.dirty = tab.doc.getValue() !== content;
        updateDocUI();
        if (isActive()) setSaveStatus(`已保存 ${ME.formatTime()}`, 'ok');
        return true;
      })
      .catch((err) => {
        if (isActive()) setSaveStatus('保存失败', 'error');
        if (!silent) ME.toast(`保存 “${path.basename(file)}” 失败：${err.message}`, 'error');
        return false;
      })
      .finally(() => (tab.saving = null));
    return tab.saving;
  }

  const save = (opts) => saveTab(active(), opts);

  async function saveAll({ silent = false } = {}) {
    const results = await Promise.all(state.tabs.filter((t) => t.dirty).map((t) => saveTab(t, { silent })));
    return results.every(Boolean);
  }

  /** 每个标签页各自计时自动保存，切到别的标签也不影响 */
  function scheduleAutoSave(tab) {
    clearTimeout(tab.autoTimer);
    tab.autoTimer = setTimeout(() => {
      if (state.settings.autoSave && tab.dirty && !tab.missing && state.tabs.includes(tab)) saveTab(tab, { silent: true });
    }, Number(state.settings.autoSaveDelay) || 1000);
  }

  /** 关闭前确保修改不会丢失；返回 false 表示用户取消 */
  async function confirmClose(tab) {
    clearTimeout(tab.autoTimer);
    if (!tab.dirty) return true;
    if (state.settings.autoSave && !tab.missing) return saveTab(tab);
    if (tab.id !== state.activeId) activateTab(tab);
    const idx = await ME.ask(`是否保存对 “${path.basename(tab.file)}” 的修改？`, {
      detail: tab.missing ? '该文件已在磁盘上被移动或删除，保存会在原位置重新创建。' : '如果不保存，修改将会丢失。',
      buttons: ['保存', '不保存', '取消']
    });
    if (idx === 0) return saveTab(tab);
    return idx === 1;
  }

  function newTab(file, content, eol) {
    return {
      id: ++tabSeq,
      file,
      doc: editor.createDoc(content),
      saved: content,
      eol,
      dirty: false,
      missing: false,
      previewRatio: 0,
      saving: null,
      autoTimer: null
    };
  }

  async function readMarkdown(file) {
    const raw = await api.fs.readFile(file);
    return { content: ME.eol.normalize(raw), eol: ME.eol.detect(raw) };
  }

  /** 切换到指定标签页（保存当前标签的预览滚动位置，恢复目标标签的） */
  function activateTab(tab, { focus = true } = {}) {
    if (!tab) return;
    const cur = active();
    if (cur && cur !== tab) cur.previewRatio = preview.getScrollRatio();
    state.activeId = tab.id;
    editor.swapDoc(tab.doc);
    editor.setReadOnly(false);
    renderPreview.flush();
    preview.setScrollRatio(tab.previewRatio || 0);
    updateDocUI();
    updateCounts();
    const c = editor.cm.getCursor();
    $('status-pos').textContent = `行 ${c.line + 1}，列 ${c.ch + 1}`;
    setSaveStatus(tab.missing ? '文件已被移动或删除' : tab.dirty ? '未保存' : '', tab.missing || tab.dirty ? 'warn' : '');
    if (state.root && path.isInside(tab.file, state.root)) {
      tree.expand(path.dirname(tab.file)).then(() => {
        if (tab.id !== state.activeId) return;
        tree.setActive(tab.file);
        tree.setSelected(tab.file);
      });
    } else tree.setActive(null);
    persistTabs();
    requestAnimationFrame(() => {
      editor.refresh();
      if (focus && state.settings.viewMode !== 'preview') editor.focus();
    });
  }

  /** 打开文件：已在标签页中则切换过去，否则新开一个标签页（插在当前标签右侧） */
  async function openFile(file, { force = false, focus = true, keepRoot = false } = {}) {
    if (!file) return;
    if (!isMarkdown(file)) {
      ME.toast('只能打开 Markdown 文件（.md / .markdown）', 'warn');
      return;
    }
    const existing = findTab(file);
    if (existing && !force) {
      if (existing.id !== state.activeId) activateTab(existing, { focus });
      else if (focus) editor.focus();
      return;
    }
    let loaded;
    try {
      loaded = await readMarkdown(file);
    } catch (err) {
      ME.toast('打开失败：' + err.message, 'error');
      return;
    }
    // 文件不在当前根目录下（如从 Finder / 资源管理器双击打开）时，把其所在目录设为根目录
    // 通过文档内链接打开根目录外的文件时保持当前文件夹不变
    if (!state.root || (!keepRoot && !path.isInside(file, state.root))) {
      await setRoot(path.dirname(file), { keepFile: true });
    }
    if (existing) {
      // 强制重新载入
      existing.saved = loaded.content;
      existing.eol = loaded.eol;
      existing.dirty = false;
      existing.missing = false;
      existing.doc.setValue(loaded.content);
      existing.doc.clearHistory();
      activateTab(existing, { focus });
      return;
    }
    const again = findTab(file); // 读取期间可能已被打开
    if (again) return activateTab(again, { focus });
    const tab = newTab(file, loaded.content, loaded.eol);
    const at = state.tabs.findIndex((t) => t.id === state.activeId);
    state.tabs.splice(at < 0 ? state.tabs.length : at + 1, 0, tab);
    activateTab(tab, { focus });
  }

  /* ---------------- 文档内链接 ---------------- */

  /** 打开链接指向的 Markdown 文档（已打开则切换标签），可带 #标题锚点 */
  async function openLinkTarget(abs, hash = '') {
    if (!(await api.fs.exists(abs).catch(() => false))) {
      ME.toast(`链接的文档不存在：${path.basename(abs)}`, 'warn', 3000);
      return;
    }
    await openFile(abs, { keepRoot: true, focus: false });
    if (hash && path.equals(state.file, abs) && state.settings.viewMode !== 'edit') {
      requestAnimationFrame(() => preview.scrollToAnchor(hash, false));
    }
  }

  /** 编辑器中 ⌘ / Ctrl + 点击链接 */
  function openLink(href) {
    if (/^(https?|mailto):/i.test(href)) return api.shell.openExternal(href);
    if (href.startsWith('#')) {
      if (state.settings.viewMode === 'edit') setViewMode('split');
      return preview.scrollToAnchor(href.slice(1));
    }
    if (!state.file) return;
    const abs = path.resolveRef(href, path.dirname(state.file));
    if (!abs) return;
    const hashAt = href.indexOf('#');
    if (isMarkdown(abs)) return openLinkTarget(abs, hashAt >= 0 ? href.slice(hashAt + 1) : '');
    if (ME.isImage(abs)) return viewer.open([{ path: abs }], 0);
    return openExternal(abs);
  }

  /** 不询问直接移除标签页 */
  function removeTab(tab) {
    clearTimeout(tab.autoTimer);
    const idx = state.tabs.indexOf(tab);
    if (idx < 0) return;
    state.tabs.splice(idx, 1);
    state.closed.push(tab.file);
    if (state.closed.length > 30) state.closed.shift();
    if (tab.id !== state.activeId) {
      updateDocUI();
      persistTabs();
      return;
    }
    const next = state.tabs[idx] || state.tabs[idx - 1];
    if (next) activateTab(next);
    else showNoFile();
  }

  async function closeTab(tab) {
    if (!tab) return false;
    if (!(await confirmClose(tab))) return false;
    removeTab(tab);
    return true;
  }

  /** 依次关闭一组标签页；遇到取消则停止，返回是否全部关闭 */
  async function closeTabs(list) {
    for (const tab of list.slice()) {
      if (!state.tabs.includes(tab)) continue;
      if (!(await closeTab(tab))) return false;
    }
    return true;
  }

  function showNoFile() {
    state.activeId = null;
    editor.showEmpty();
    editor.setReadOnly(true);
    preview.clear();
    tree.setActive(null);
    updateDocUI();
    updateCounts();
    setSaveStatus('');
    persistTabs();
  }

  async function reopenClosedTab() {
    while (state.closed.length) {
      const file = state.closed.pop();
      if (findTab(file)) continue;
      if (await api.fs.exists(file).catch(() => false)) return openFile(file);
    }
  }

  function cycleTab(step) {
    if (state.tabs.length < 2) return;
    const idx = state.tabs.findIndex((t) => t.id === state.activeId);
    activateTab(state.tabs[(idx + step + state.tabs.length) % state.tabs.length]);
  }

  function reorderTab(id, index) {
    const tab = tabById(id);
    if (!tab) return;
    const from = state.tabs.indexOf(tab);
    state.tabs.splice(from, 1);
    state.tabs.splice(index > from ? index - 1 : index, 0, tab);
    updateDocUI();
    persistTabs();
  }

  async function onTabContextMenu(id) {
    const tab = tabById(id);
    if (!tab) return;
    const action = await api.showContextMenu('tab', tab.file);
    const idx = state.tabs.indexOf(tab);
    switch (action) {
      case 'close-tab':
        return closeTab(tab);
      case 'close-others':
        return closeTabs(state.tabs.filter((t) => t !== tab));
      case 'close-right':
        return closeTabs(state.tabs.slice(idx + 1));
      case 'close-saved':
        return closeTabs(state.tabs.filter((t) => !t.dirty));
      case 'close-all':
        return closeTabs(state.tabs);
      case 'locate':
        if (tab.id !== state.activeId) activateTab(tab);
        if (state.root && path.isInside(tab.file, state.root)) {
          if (!state.settings.sidebarVisible) toggleSidebar();
          await tree.expand(path.dirname(tab.file));
          tree.setSelected(tab.file);
          const row = tree.findRow(tab.file);
          if (row) row.scrollIntoView({ block: 'nearest' });
        }
        return;
      case 'reveal':
        return api.fs.reveal(tab.file);
      case 'copy-path':
        await api.clipboard.writeText(tab.file);
        return ME.toast('已复制路径', 'success', 1400);
      default:
    }
  }

  /** 外部修改：逐个检查受影响的标签页 */
  async function onExternalChange(changed) {
    await tree.refresh(changed);
    const affected = state.tabs.filter((t) => changed.some((c) => path.equals(c, t.file) || path.isInside(t.file, c)));
    for (const tab of affected) {
      const isActive = tab.id === state.activeId;
      let exists = true;
      try {
        exists = await api.fs.exists(tab.file);
      } catch (_) {}
      if (!exists) {
        if (!tab.missing) {
          tab.missing = true;
          tab.dirty = true; // 保留编辑器中的内容，关闭时会提示保存
          ME.toast(`“${path.basename(tab.file)}” 已被移动或删除`, 'warn');
          if (isActive) setSaveStatus('文件已被移动或删除', 'warn');
        }
        continue;
      }
      if (tab.saving) continue;
      let disk = await api.fs.readFile(tab.file).catch(() => null);
      if (disk === null) continue;
      disk = ME.eol.normalize(disk);
      const current = tab.doc.getValue();
      if (tab.missing) {
        // 文件又回来了（如 git checkout）
        tab.missing = false;
        tab.saved = disk;
        tab.dirty = current !== disk;
        continue;
      }
      if (disk === tab.saved || disk === current) {
        tab.saved = disk;
        tab.dirty = current !== disk;
        continue;
      }
      if (tab.dirty) {
        ME.toast(`“${path.basename(tab.file)}” 已在外部被修改，当前编辑内容尚未保存`, 'warn', 4000);
        continue;
      }
      tab.saved = disk;
      if (isActive) {
        editor.reload(disk);
        renderPreview.flush();
        updateCounts();
        setSaveStatus('已从磁盘重新载入', 'ok');
      } else {
        const cursor = tab.doc.getCursor();
        tab.doc.setValue(disk);
        tab.doc.setCursor(cursor);
      }
    }
    if (affected.length) updateDocUI();
  }

  /* ================================================================ 目录 */

  async function setRoot(dir, { keepFile = false } = {}) {
    // 换文件夹时关闭不在新文件夹里的标签页（有未保存修改会逐个询问，取消则不切换）
    if (!keepFile && !(await closeTabs(state.tabs.filter((t) => !dir || !path.isInside(t.file, dir))))) return;
    state.root = dir;
    clearTreeSearchUI();
    $('app').classList.toggle('no-root', !dir);
    $('folder-name').textContent = dir ? path.basename(dir) : '未打开文件夹';
    $('folder-name').title = dir || '';
    const sameRoot = state.settings.lastFolder === dir;
    await tree.setRoot(dir, sameRoot ? state.settings.expandedDirs || [] : []);
    await api.fs.watch(dir);
    persistUiState({ lastFolder: dir, ...(sameRoot ? {} : { expandedDirs: [] }) });
    state.settings.lastFolder = dir;
    updateDocUI();
  }

  async function openFolder() {
    const dir = await api.dialog.openFolder();
    if (dir) await setRoot(dir);
  }

  /** 新建操作的目标目录：选中的目录 > 选中文件所在目录 > 当前文件所在目录 > 根目录 */
  function targetDir() {
    const sel = tree.selected;
    if (sel && state.root && path.isInside(sel, state.root)) {
      const row = tree.findRow(sel);
      if (row) return row.dataset.dir === '1' ? sel : path.dirname(sel);
    }
    if (state.file && state.root && path.isInside(state.file, state.root)) return path.dirname(state.file);
    return state.root;
  }

  function displayDir(dir) {
    return dir === state.root ? path.basename(dir) : path.relative(state.root, dir) || path.basename(dir);
  }

  async function newFile(dir = targetDir()) {
    if (!dir) {
      ME.toast('请先打开一个文件夹', 'warn');
      return openFolder();
    }
    const name = await ME.prompt({
      title: '新建 Markdown 文件',
      desc: `位置：${displayDir(dir)}/`,
      value: '未命名.md',
      okText: '创建'
    });
    if (!name) return;
    try {
      const file = await api.fs.createFile(dir, name);
      await tree.expand(dir);
      await tree.refresh([file]);
      await openFile(file);
    } catch (err) {
      ME.toast(err.message, 'error');
    }
  }

  async function newFolder(dir = targetDir()) {
    if (!dir) {
      ME.toast('请先打开一个文件夹', 'warn');
      return openFolder();
    }
    const name = await ME.prompt({ title: '新建文件夹', desc: `位置：${displayDir(dir)}/`, value: '新建文件夹', okText: '创建' });
    if (!name) return;
    try {
      const folder = await api.fs.createFolder(dir, name);
      await tree.expand(dir);
      await tree.refresh([folder]);
      tree.setSelected(folder);
    } catch (err) {
      ME.toast(err.message, 'error');
    }
  }

  async function renameItem(p) {
    const oldName = path.basename(p);
    const name = await ME.prompt({ title: '重命名', desc: path.relative(state.root, path.dirname(p)) || path.basename(state.root), value: oldName, okText: '重命名' });
    if (!name || name === oldName) return;
    try {
      const next = await api.fs.rename(p, name);
      tree.remapPath(p, next);
      let touched = false;
      for (const tab of state.tabs) {
        if (!path.isInside(tab.file, p)) continue;
        tab.file = next + tab.file.slice(p.length);
        touched = true;
      }
      if (touched) {
        updateDocUI();
        renderPreview.flush();
        persistTabs();
      }
      await tree.refresh([p, next]);
      tree.setActive(state.file);
      persistUiState({ expandedDirs: Array.from(tree.expanded) });
    } catch (err) {
      ME.toast(err.message, 'error');
    }
  }

  /** 拖放移动文件 / 目录：附件跟随、共用附件保留、同名自动改名并改写引用 */
  async function moveItem(src, targetDir, isDir = false) {
    if (!state.root || !path.isInside(src, state.root) || !path.isInside(targetDir, state.root)) return;
    const idx = await ME.ask(`把 “${path.basename(src)}” 移动到 “${displayDir(targetDir)}”？`, {
      detail: isDir
        ? '文件夹及其中所有内容都会一起移动。'
        : 'Markdown 引用的附件会一起移动；被其它文档共用的附件留在原处并自动更新引用。目标有同名时会自动改名。',
      buttons: ['移动', '取消']
    });
    if (idx !== 0) return;

    // 先保存受影响的打开文档，确保主进程解析到的是磁盘上最新内容
    const affected = state.tabs.filter((t) => path.equals(t.file, src) || (isDir && path.isInside(t.file, src)));
    for (const t of affected) if (t.dirty) await saveTab(t, { silent: true });

    let res;
    try {
      res = await api.fs.moveItem(src, targetDir, state.root);
    } catch (err) {
      ME.toast(`移动失败：${err.message}`, 'error');
      return;
    }
    if (res.newPath === src) return;

    for (const tab of state.tabs) {
      if (path.equals(tab.file, src)) tab.file = res.newPath;
      else if (res.isDir && path.isInside(tab.file, src)) tab.file = res.newPath + tab.file.slice(src.length);
    }

    tree.remapPath(src, res.newPath);
    await tree.refresh([src, res.newPath, ...res.assets.flatMap((a) => [a.from, a.to])]);
    tree.setActive(state.file);

    // 正打开且引用被改写时重新载入，同步编辑器与预览
    const tab = active();
    if (tab && path.equals(tab.file, res.newPath) && res.rewritten) {
      try {
        const loaded = await readMarkdown(res.newPath);
        tab.saved = loaded.content;
        tab.eol = loaded.eol;
        tab.dirty = false;
        tab.doc.setValue(loaded.content);
        tab.doc.clearHistory();
        setSaveStatus('已更新引用', 'ok');
      } catch (_) {}
    }

    updateDocUI();
    renderPreview.flush();
    persistTabs();

    const notes = [];
    if (res.moved) notes.push(`${res.moved} 个附件已跟随`);
    if (res.skipped.length) notes.push(`${res.skipped.length} 个共用附件留在原处`);
    if (res.renamed) notes.push('同名已自动改名');
    ME.toast(`已移动${notes.length ? '（' + notes.join('，') + '）' : ''}`, 'success', 3200);
  }

  async function trashItem(p, isDir) {
    const trash = ME.platform.trash;
    const idx = await ME.ask(`确定要将 “${path.basename(p)}” 移到${trash}吗？`, {
      detail: isDir ? `该文件夹及其中所有内容都会被移到${trash}。` : `可以在${trash}中恢复。`,
      buttons: [`移到${trash}`, '取消'],
      danger: true
    });
    if (idx !== 0) return;
    try {
      // 被删除的文件直接关闭对应标签页，不再提示保存
      state.tabs.filter((t) => path.isInside(t.file, p)).forEach(removeTab);
      await api.fs.trash(p);
      await tree.refresh([p]);
    } catch (err) {
      ME.toast('删除失败：' + err.message, 'error');
    }
  }

  async function onContextMenu(kind, p) {
    const action = await api.showContextMenu(kind, p);
    if (!action) return;
    switch (action) {
      case 'new-file':
        return newFile(p);
      case 'new-folder':
        return newFolder(p);
      case 'rename':
        return renameItem(p);
      case 'trash':
        return trashItem(p, kind === 'dir');
      case 'open':
        return openFile(p);
      case 'preview':
        return previewImage(p);
      case 'open-external':
        return openExternal(p);
      case 'reveal':
        return api.fs.reveal(p);
      case 'refresh':
        return tree.refresh();
      case 'copy-path':
        await api.clipboard.writeText(p);
        return ME.toast('已复制路径', 'success', 1400);
      default:
    }
  }

  /* ================================================================ 滚动同步 */

  let scrollLock = null;
  let scrollLockTimer = null;
  function syncScroll(from) {
    if (!state.settings.syncScroll || state.settings.viewMode !== 'split') return;
    if (scrollLock && scrollLock !== from) return;
    scrollLock = from;
    clearTimeout(scrollLockTimer);
    scrollLockTimer = setTimeout(() => (scrollLock = null), 120);
    if (from === 'editor') preview.setScrollRatio(editor.getScrollRatio());
    else editor.setScrollRatio(preview.getScrollRatio());
  }

  /* ================================================================ 菜单 */

  function isTextInputFocused() {
    const a = document.activeElement;
    return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable) && !a.closest('.CodeMirror');
  }

  async function onMenuAction(action, payload) {
    switch (action) {
      case 'open-settings':
        return settingsPanel.open();
      case 'open-folder':
        return openFolder();
      case 'close-folder':
        if (await closeTabs(state.tabs)) await setRoot(null, { keepFile: true });
        return;
      case 'new-file':
        return newFile();
      case 'new-folder':
        return newFolder();
      case 'save':
        return save();
      case 'save-all':
        return saveAll();
      case 'save-and-close':
        if (await saveAll()) api.closeNow();
        return;
      case 'close-tab':
        // 设置弹窗、图片查看器等打开时，Mod+W 先关闭它们
        {
          const dlg = document.querySelector('dialog[open]');
          if (dlg) return dlg.close();
        }
        if (active()) return closeTab(active());
        return api.closeWindow();
      case 'reopen-tab':
        return reopenClosedTab();
      case 'next-tab':
        return cycleTab(payload);
      case 'reveal-current':
        if (state.file) api.fs.reveal(state.file);
        return;
      case 'toggle-sidebar':
        return toggleSidebar();
      case 'view-mode':
        return setViewMode(payload);
      case 'font-size': {
        const cur = state.settings.editorFontSize;
        const next = payload === 0 ? 15 : Math.max(11, Math.min(28, cur + payload));
        return updateSettings({ editorFontSize: next });
      }
      case 'undo':
      case 'redo':
        if (editor.hasFocus()) editor.exec(action);
        else if (isTextInputFocused()) document.execCommand(action);
        return;
      case 'paste-plain': {
        const text = await api.clipboard.readText().catch(() => '');
        if (editor.hasFocus() && state.file) editor.pastePlain(text);
        else if (isTextInputFocused()) document.execCommand('insertText', false, text);
        return;
      }
      case 'select-all':
        if (editor.hasFocus()) editor.exec('selectAll');
        else if (isTextInputFocused()) document.activeElement.select();
        else if (state.settings.viewMode === 'preview') {
          const r = document.createRange();
          r.selectNodeContents($('preview'));
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(r);
        }
        return;
      case 'find':
      case 'replace':
        if (!state.file) return;
        if (state.settings.viewMode === 'preview') setViewMode('split');
        editor.focus();
        editor.exec(action === 'find' ? 'findPersistent' : 'replace');
        return;
      case 'format':
        if (state.file && editor.hasFocus()) editor.format(payload);
        return;
      default:
    }
  }

  /* ================================================================ 拖放 */

  /** 拖入的是文件夹则作为根目录打开，是 Markdown 文件则直接打开 */
  async function openDroppedPath(p) {
    if (!p) return;
    try {
      const st = await api.fs.stat(p);
      if (st.isDir) await setRoot(p);
      else if (isMarkdown(p)) await openFile(p);
      else ME.toast('只能打开文件夹或 Markdown 文件', 'warn');
    } catch (_) {}
  }

  function initWindowDrop() {
    // 阻止拖入文件时页面被导航
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => {
      if (e.defaultPrevented) return; // 编辑器已处理
      e.preventDefault();
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) openDroppedPath(api.getPathForFile(f));
    });
  }

  /* ================================================================ 启动 */

  async function restoreTabs(files, activeFile) {
    const list = Array.isArray(files) && files.length ? files : activeFile ? [activeFile] : [];
    for (const file of list) {
      if (!isMarkdown(file) || findTab(file)) continue;
      try {
        const { content, eol } = await readMarkdown(file);
        state.tabs.push(newTab(file, content, eol));
      } catch (_) {
        // 文件已不存在，跳过
      }
    }
    if (!state.tabs.length) return;
    activateTab(findTab(activeFile) || state.tabs[state.tabs.length - 1]);
  }

  async function init() {
    document.body.classList.add('platform-' + api.platform);
    ME.mountIcons();
    ME.localizePlatform();
    state.settings = await api.settings.get();

    editor = new ME.Editor($('editor'), {
      getFilePath: () => state.file,
      onChange: () => {
        if (!state.file) return;
        const dirty = editor.getValue() !== state.saved || active().missing;
        if (dirty !== state.dirty) {
          state.dirty = dirty;
          updateDocUI();
        }
        if (dirty) setSaveStatus('未保存', 'warn');
        renderPreview();
        updateCountsLazy();
        if (state.settings.autoSave) scheduleAutoSave(active());
      },
      onCursor: (c) => {
        if (state.file) $('status-pos').textContent = `行 ${c.line + 1}，列 ${c.ch + 1}`;
      },
      onScroll: () => syncScroll('editor'),
      shouldConvertTable: () => state.settings.pasteTableAsMarkdown !== false,
      onDropFiles: (files) => openDroppedPath(api.getPathForFile(files[0])),
      onOpenLink: openLink
    });
    editor.setReadOnly(true);

    mdToolbar = new ME.MdToolbar($('md-toolbar'), {
      editor,
      canEdit: () => !!state.file,
      pickImages: () => api.dialog.pickImages({ defaultPath: state.file ? path.dirname(state.file) : state.root })
    });
    mdToolbar.setEnabled(false);

    tabBar = new ME.TabBar($('tabbar'), {
      onActivate: (id) => activateTab(tabById(id)),
      onClose: (id) => closeTab(tabById(id)),
      onContextMenu: onTabContextMenu,
      onReorder: reorderTab,
      onDropFile: (p) => openFile(p)
    });

    preview = new ME.Preview($('preview'), $('preview-pane'), {
      onOpenFile: (p, hash) => openLinkTarget(p, hash),
      onOpenLocal: (p) => openExternal(p),
      onImageClick: (items, index) => viewer.open(items, index),
      onScroll: () => syncScroll('preview'),
      /** 预览勾选核对清单：只替换源码对应行的 [ ] / [x]，保留撤销历史与光标 */
      onToggleTask: (index) => {
        if (!state.file || state.settings.viewMode === 'edit') return false;
        const cm = editor.cm;
        const item = ME.taskList.parse(editor.getValue())[index];
        if (!item) return false;
        const cursor = cm.getCursor();
        cm.replaceRange(
          item.checked ? '[ ]' : '[x]',
          { line: item.line, ch: item.start },
          { line: item.line, ch: item.end },
          '+tasktoggle'
        );
        cm.setCursor(cursor);
        return true;
      },
      canEditImages: () => !!state.file,
      onResizeImage: (req) => {
        const r = editor.setImageSize(req);
        if (r === 'not-found') ME.toast('没能在源码中定位这张图片（可能是引用式写法），请在编辑器中手动修改', 'warn', 3200);
        else if (r === 'reset') ME.toast('已还原为原始尺寸', 'success', 1400);
        else if (r === 'resized') ME.toast(`图片尺寸已设为 ${req.width} × ${req.height}`, 'success', 1400);
      },
      /** 预览表格编辑：只替换源码中对应的表格块，保留其它内容与缩进 */
      onEditTable: ({ block, rows, aligns }) => {
        const cm = editor.cm;
        const cols = rows[0] ? rows[0].length : 0;
        const md = ME.tablePaste.toMarkdown({ cells: rows, aligns, cols });
        const indent = (/^\s*/.exec(cm.getLine(block.start)) || [''])[0];
        const text = indent ? md.split('\n').map((l) => indent + l).join('\n') : md;
        const last = cm.lastLine();
        const hasNext = block.end < last;
        const to = hasNext ? { line: block.end + 1, ch: 0 } : { line: last, ch: cm.getLine(last).length };
        cm.replaceRange(text + (hasNext ? '\n' : ''), { line: block.start, ch: 0 }, to, '+tableedit');
        return true;
      }
    });

    viewer = new ME.ImageViewer({
      openExternal: (it) => (it.path ? openExternal(it.path) : api.shell.openExternal(it.url))
    });

    tree = new ME.FileTree($('tree'), {
      onOpen: (p) => openFile(p),
      onPreview: (p) => previewImage(p),
      onOpenExternal: (p) => openExternal(p),
      onMove: (src, dir, isDir) => moveItem(src, dir, isDir),
      onContextMenu,
      onExpandChange: (list) => persistUiState({ expandedDirs: list }),
      getReadOpts: () => ({
        showHidden: !!state.settings.showHiddenFiles,
        showAll: !!state.settings.showAllFiles,
        sort: state.settings.treeSort || 'ctimeDesc'
      })
    });

    settingsPanel = new ME.SettingsPanel({
      getSettings: () => state.settings,
      update: updateSettings,
      rememberTab: (tab) => {
        state.settings.settingsTab = tab;
        api.settings.set({ settingsTab: tab }).catch(() => {});
      },
      reset: async () => {
        const prev = state.settings;
        state.settings = await api.settings.reset();
        applySettings(prev);
      }
    });

    applySettings();
    initSidebarResizer();
    initPaneResizer();
    initWindowDrop();

    // 按钮
    $('btn-open-folder').addEventListener('click', openFolder);
    $('btn-open-folder-2').addEventListener('click', openFolder);
    $('welcome-open').addEventListener('click', openFolder);
    $('welcome-new').addEventListener('click', () => newFile());
    $('btn-new-file').addEventListener('click', () => newFile());
    $('btn-new-folder').addEventListener('click', () => newFolder());
    $('btn-collapse').addEventListener('click', () => tree.collapseAll());
    $('btn-toggle-sidebar').addEventListener('click', toggleSidebar);
    $('btn-settings').addEventListener('click', () => settingsPanel.open());
    document.querySelectorAll('#view-mode button').forEach((b) => b.addEventListener('click', () => setViewMode(b.dataset.mode)));
    $('tree-sortbar').addEventListener('click', onTreeSortClick);
    initTreeSearch();

    api.onMenuAction(onMenuAction);
    api.onFsChanged((changed) => onExternalChange(changed));
    api.onOpenFile((p) => openFile(p));

    window.addEventListener('blur', () => {
      if (state.settings.autoSave) state.tabs.filter((t) => t.dirty && !t.missing).forEach((t) => saveTab(t, { silent: true }));
    });

    // 恢复上次的工作区（文件夹 + 所有标签页）
    const { lastFolder, lastFile } = state.settings;
    $('app').classList.add('no-root');
    if (lastFolder && (await api.fs.exists(lastFolder).catch(() => false))) {
      await setRoot(lastFolder, { keepFile: true });
      await restoreTabs(state.settings.openFiles, lastFile);
    }
    updateDocUI();
    document.body.classList.add('ready');
  }

  // 暴露给自动化测试
  window.__markeasy = {
    state,
    get editor() {
      return editor;
    },
    get tree() {
      return tree;
    },
    get preview() {
      return preview;
    },
    get mdToolbar() {
      return mdToolbar;
    },
    get tabBar() {
      return tabBar;
    },
    setRoot,
    openFile,
    moveItem,
    save,
    saveAll,
    closeTab: (file) => closeTab(file ? findTab(file) : active()),
    /** 自动化测试：恢复默认设置（可附加覆盖项）并立即应用，保证各测试模块互不影响 */
    async resetSettings(patch = {}) {
      const prev = state.settings;
      state.settings = await api.settings.reset();
      if (Object.keys(patch).length) state.settings = await api.settings.set(patch);
      applySettings(prev);
    },
    activateTab: (file) => activateTab(findTab(file)),
    onMenuAction
  };

  init().catch((err) => {
    console.error(err);
    ME.toast('初始化失败：' + err.message, 'error', 8000);
  });
})();
