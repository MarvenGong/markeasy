/* 编辑器：CodeMirror 封装 + 图片粘贴/拖拽 + 常用格式命令 */
(function () {
  'use strict';

  const ME = window.ME;
  const { path, isImage } = ME;

  const FONT_STACKS = {
    // 依次为 macOS / Windows / Linux 的常见字体，按顺序回退
    mono: '"SF Mono", Menlo, "Cascadia Mono", Consolas, "JetBrains Mono", "PingFang SC", "Microsoft YaHei", monospace',
    system:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
    serif: '"Songti SC", STSong, SimSun, "Noto Serif CJK SC", Georgia, serif'
  };

  class Editor {
    /**
     * @param {HTMLElement} el
     * @param {{getFilePath:Function, onChange:Function, onCursor:Function, onScroll:Function}} opts
     */
    constructor(el, opts) {
      this.opts = opts;
      this.silent = false;
      this.cm = CodeMirror(el, {
        value: '',
        mode: { name: 'gfm', highlightFormatting: true, fencedCodeBlockHighlighting: true },
        lineWrapping: true,
        lineNumbers: false,
        tabSize: 2,
        indentUnit: 2,
        indentWithTabs: false,
        styleActiveLine: { nonEmpty: false },
        matchBrackets: true,
        placeholder: `开始输入 Markdown…  直接 ${ME.platform.shortcut('Mod+V')} 粘贴截图即可插入图片`,
        spellcheck: false,
        autocorrect: false,
        extraKeys: {
          Enter: 'newlineAndIndentContinueMarkdownList',
          Tab: (cm) => {
            if (cm.somethingSelected()) cm.execCommand('indentMore');
            else cm.replaceSelection(' '.repeat(cm.getOption('indentUnit')), 'end');
          },
          'Shift-Tab': 'indentLess',
          'Cmd-/': () => this.format('quote'),
          'Ctrl-/': () => this.format('quote')
        }
      });

      this.cm.on('changes', () => {
        if (!this.silent) this.opts.onChange(this.getValue());
      });
      this.cm.on('cursorActivity', () => this.opts.onCursor && this.opts.onCursor(this.cm.getCursor()));
      this.cm.on('scroll', () => this.opts.onScroll && this.opts.onScroll());
      this.cm.on('paste', (cm, e) => this.handlePaste(e));
      this.cm.on('drop', (cm, e) => this.handleDrop(e));
      // ⌘ / Ctrl + 点击源码中的链接：直接打开
      this.cm.on('mousedown', (cm, e) => {
        if (e.button !== 0 || !(ME.platform.isMac ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return;
        const pos = cm.coordsChar({ left: e.clientX, top: e.clientY }, 'window');
        const href = Editor.linkAt(cm.getLine(pos.line), pos.ch);
        if (!href || !this.opts.onOpenLink) return;
        e.preventDefault();
        this.opts.onOpenLink(href);
      });
    }

    /* ---------------- 内容 ---------------- */

    getValue() {
      return this.cm.getValue();
    }

    /** 载入新文档：重置撤销历史 */
    load(content) {
      this.silent = true;
      this.cm.setValue(content);
      this.cm.clearHistory();
      this.cm.setCursor(0, 0);
      this.cm.scrollTo(0, 0);
      this.silent = false;
    }

    /** 外部修改后重新载入，尽量保留光标与滚动位置 */
    reload(content) {
      const cursor = this.cm.getCursor();
      const info = this.cm.getScrollInfo();
      this.silent = true;
      this.cm.setValue(content);
      this.silent = false;
      this.cm.setCursor(cursor);
      this.cm.scrollTo(info.left, info.top);
    }

    /* ---------------- 多标签页：每个标签一个独立文档（撤销历史、光标、滚动位置互不影响） ---------------- */

    createDoc(content) {
      return CodeMirror.Doc(content, this.cm.getOption('mode'));
    }

    /** 切换到另一个文档，不触发 onChange */
    swapDoc(doc) {
      this.silent = true;
      try {
        this.cm.swapDoc(doc);
      } finally {
        this.silent = false;
      }
    }

    /** 没有打开的文件时显示的空文档 */
    showEmpty() {
      if (!this.emptyDoc) this.emptyDoc = this.createDoc('');
      this.swapDoc(this.emptyDoc);
    }

    focus() {
      this.cm.focus();
    }

    hasFocus() {
      return this.cm.hasFocus();
    }

    refresh() {
      this.cm.refresh();
    }

    setReadOnly(ro) {
      this.cm.setOption('readOnly', ro ? 'nocursor' : false);
    }

    applySettings(s) {
      const root = document.documentElement.style;
      root.setProperty('--editor-font-size', s.editorFontSize + 'px');
      root.setProperty('--editor-font', FONT_STACKS[s.editorFontFamily] || FONT_STACKS.mono);
      root.setProperty('--editor-line-height', String(s.lineHeight));
      this.cm.setOption('lineNumbers', !!s.lineNumbers);
      this.cm.setOption('lineWrapping', !!s.lineWrapping);
      const tab = Number(s.tabSize) || 2;
      this.cm.setOption('tabSize', tab);
      this.cm.setOption('indentUnit', tab);
      // 字号/字体变化后需要重新测量
      requestAnimationFrame(() => this.cm.refresh());
    }

    /* ---------------- 滚动同步 ---------------- */

    getScrollRatio() {
      const info = this.cm.getScrollInfo();
      const max = info.height - info.clientHeight;
      return max > 0 ? info.top / max : 0;
    }

    setScrollRatio(r) {
      const info = this.cm.getScrollInfo();
      this.cm.scrollTo(null, r * (info.height - info.clientHeight));
    }

    /* ---------------- 图片 / HTML 粘贴与拖拽 ---------------- */

    collectFiles(dt) {
      if (!dt) return [];
      const files = [];
      const seen = new Set();
      const push = (f) => {
        if (!f) return;
        const key = `${f.name}|${f.size}|${f.type}`;
        if (seen.has(key)) return;
        seen.add(key);
        files.push(f);
      };
      Array.from(dt.files || []).forEach(push);
      if (!files.length && dt.items) {
        Array.from(dt.items)
          .filter((it) => it.kind === 'file')
          .forEach((it) => push(it.getAsFile()));
      }
      return files;
    }

    static isImageFile(f) {
      return (f.type && f.type.startsWith('image/')) || isImage(f.name);
    }

    static isHtmlFile(f) {
      return f.type === 'text/html' || ME.isHtml(f.name);
    }

    collectImageFiles(dt) {
      return this.collectFiles(dt).filter(Editor.isImageFile);
    }

    /** 可插入编辑器的文件：图片 + HTML 单文件 */
    collectInsertable(dt) {
      return this.collectFiles(dt).filter((f) => Editor.isImageFile(f) || Editor.isHtmlFile(f));
    }

    handlePaste(e) {
      const dt = e.clipboardData;
      if (!dt) return;
      const inCode = this.inCodeBlock();

      // 1. 表格（Excel / 在线表格 / 网页表格）→ Markdown 表格
      const convert = this.opts.shouldConvertTable ? this.opts.shouldConvertTable() : true;
      if (convert && !inCode) {
        let result = null;
        try {
          result = ME.tablePaste.fromClipboard(dt);
        } catch (err) {
          console.warn('[paste] table convert failed', err);
        }
        if (result && result.markdown) {
          e.preventDefault();
          this.insertBlock(result.markdown);
          ME.toast(`已粘贴为 Markdown 表格（${result.rows} 行 × ${result.cols} 列），${ME.platform.shortcut('Mod+Shift+V')} 可粘贴为纯文本`, 'success', 2600);
          return;
        }
        if (result && typeof result.plain === 'string') {
          // 单个单元格：按纯文本粘贴，避免 Office 附带的截图被当成图片插入
          e.preventDefault();
          this.cm.replaceSelection(result.plain.replace(/\n+/g, ' '));
          return;
        }
      }

      // 2. 从 Finder / 资源管理器复制的 HTML 文件
      const htmlFiles = this.collectFiles(dt).filter((f) => ME.isHtml(f.name) && window.api.getPathForFile(f));
      if (htmlFiles.length && !inCode) {
        e.preventDefault();
        this.cm.replaceSelection('');
        this.insertFiles(htmlFiles, this.cm.getCursor());
        return;
      }

      // 3. 图片
      const files = this.collectImageFiles(dt);
      if (!files.length) return; // 交给默认粘贴
      const hasDiskPath = files.some((f) => window.api.getPathForFile(f));
      const text = dt.getData('text/plain');
      // Office / WPS 等复制文字时会额外附带一张渲染截图；有文字且不是磁盘上的图片文件时按文字粘贴
      if (!hasDiskPath && text && text.trim()) return;
      if (inCode && text && text.trim()) return;
      e.preventDefault();
      this.cm.replaceSelection('');
      this.insertFiles(files, this.cm.getCursor());
    }

    /** 光标是否位于 ``` / ~~~ 围栏代码块内 */
    inCodeBlock() {
      const line = this.cm.getCursor('from').line;
      let open = null;
      for (let i = 0; i < line; i++) {
        const m = /^ {0,3}(`{3,}|~{3,})/.exec(this.cm.getLine(i));
        if (!m) continue;
        if (!open) open = m[1];
        else if (m[1][0] === open[0] && m[1].length >= open.length) open = null;
      }
      return !!open;
    }

    /** 以独立块的形式插入（前后补空行，避免表格与相邻段落粘连） */
    insertBlock(text) {
      const cm = this.cm;
      const from = cm.getCursor('from');
      const to = cm.getCursor('to');
      const before = cm.getLine(from.line).slice(0, from.ch);
      const after = cm.getLine(to.line).slice(to.ch);
      let prefix = '';
      if (before.trim()) prefix = '\n\n';
      else if (from.line > 0 && cm.getLine(from.line - 1).trim()) prefix = '\n';
      let suffix = '';
      if (after.trim()) suffix = '\n\n';
      else if (to.line < cm.lastLine() && cm.getLine(to.line + 1).trim()) suffix = '\n';
      else if (to.line === cm.lastLine()) suffix = '\n';
      let range = null;
      cm.operation(() => {
        if (before && !before.trim()) {
          // 去掉光标前的缩进，表格必须顶格
          cm.replaceRange('', { line: from.line, ch: 0 }, from);
        }
        cm.replaceSelection(prefix + text + suffix, 'end');
        const endIdx = cm.indexFromPos(cm.getCursor()) - suffix.length;
        range = { from: cm.posFromIndex(endIdx - text.length), to: cm.posFromIndex(endIdx) };
      });
      cm.scrollIntoView(null, 60);
      cm.focus();
      return range;
    }

    pastePlain(text) {
      this.cm.replaceSelection(String(text || ''));
      this.cm.focus();
    }

    /** 从左侧文件树拖入的文件 */
    treeItemFrom(dt) {
      if (!dt || !Array.from(dt.types || []).includes(ME.FileTree.DRAG_TYPE)) return null;
      try {
        return JSON.parse(dt.getData(ME.FileTree.DRAG_TYPE));
      } catch (_) {
        return null;
      }
    }

    /**
     * 文件树拖入：Markdown → 跳转链接，图片 → 图片引用，其它文件 → 普通链接。
     * 链接文字为文件名（Markdown 去掉扩展名）；拖到选中的文字上则用选中文字。
     */
    insertTreeLink(item, pos) {
      const mdPath = this.opts.getFilePath();
      if (!mdPath) {
        ME.toast('请先打开一个 Markdown 文件，再把文件拖进来生成链接', 'warn');
        return;
      }
      if (path.equals(item.path, mdPath)) {
        ME.toast('不能链接到文档自身', 'warn');
        return;
      }
      const href = path.relativeLink(path.dirname(mdPath), item.path);
      const base = path.basename(item.path);
      let text;
      if (item.kind === 'image') {
        text = `![${Editor.escapeLinkText(base.replace(/\.[^.]+$/, ''))}](${href})`;
      } else {
        const label = item.kind === 'markdown' ? base.replace(/\.(md|markdown|mdown|mkd)$/i, '') : base;
        text = `[${Editor.escapeLinkText(label)}](${href})`;
      }
      const at = pos;
      // 选中了文字时拖到选区内：用选中的文字作为链接文字
      const sel = this.cm.getSelection();
      const from = this.cm.getCursor('from');
      const to = this.cm.getCursor('to');
      const inSel = sel && !sel.includes('\n') && this.cm.indexFromPos(at) >= this.cm.indexFromPos(from) && this.cm.indexFromPos(at) <= this.cm.indexFromPos(to);
      if (inSel && item.kind !== 'image') {
        text = `[${Editor.escapeLinkText(sel)}](${href})`;
        this.cm.replaceRange(text, from, to, '+treelink');
        this.cm.setCursor(this.cm.posFromIndex(this.cm.indexFromPos(from) + text.length));
      } else {
        this.cm.replaceRange(text, at, at, '+treelink');
        this.cm.setCursor(this.cm.posFromIndex(this.cm.indexFromPos(at) + text.length));
      }
      this.cm.focus();
      ME.toast(item.kind === 'image' ? '已插入图片引用' : item.kind === 'markdown' ? '已插入文档链接，在预览中点击即可打开' : '已插入文件链接', 'success', 1800);
    }

    /** 源码某一行中 ch 位置所在的链接地址（Markdown 链接 / 图片 / 自动链接） */
    static linkAt(line, ch) {
      const re = /!?\[(?:\\.|[^\]\\])*\]\(\s*(<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)|<(https?:\/\/[^>\s]+)>/g;
      let m;
      while ((m = re.exec(line))) {
        if (ch < m.index || ch > m.index + m[0].length) continue;
        let href = m[1] || m[2];
        if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1);
        return href;
      }
      return null;
    }

    static escapeLinkText(t) {
      return String(t).replace(/([\\\[\]])/g, '\\$1').replace(/\s+/g, ' ').trim();
    }

    handleDrop(e) {
      const treeItem = this.treeItemFrom(e.dataTransfer);
      if (treeItem) {
        e.preventDefault();
        const pos = this.cm.coordsChar({ left: e.clientX, top: e.clientY }, 'window');
        this.insertTreeLink(treeItem, pos);
        return;
      }
      const files = this.collectInsertable(e.dataTransfer);
      if (!files.length) {
        // 其它文件：交给应用处理（打开 md / 文件夹），不要把文件内容插入编辑器
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
          e.preventDefault();
          if (this.opts.onDropFiles) this.opts.onDropFiles(Array.from(e.dataTransfer.files));
        }
        return;
      }
      e.preventDefault();
      const pos = this.cm.coordsChar({ left: e.clientX, top: e.clientY }, 'window');
      this.cm.setCursor(pos);
      this.insertFiles(files, pos);
    }

    /** HTML 嵌入片段：标准 iframe 写法，Typora / VS Code 等也能识别 */
    static htmlEmbedSnippet(relPath, height = 600) {
      // 保留中文等可读字符，只转义会破坏路径或属性的字符
      let readable = relPath;
      try {
        readable = decodeURIComponent(relPath);
      } catch (_) {}
      readable = readable.replace(/[%"#?<>\s]/g, (c) => encodeURIComponent(c));
      return `<iframe src="${readable}" width="100%" height="${height}" frameborder="0"></iframe>`;
    }

    /** 保存单个文件到附件目录，返回要插入的 Markdown 片段 */
    async saveOne(mdPath, file) {
      const srcPath = window.api.getPathForFile(file);
      if (Editor.isHtmlFile(file) && !Editor.isImageFile(file)) {
        let saved;
        if (srcPath && ME.isHtml(srcPath)) {
          saved = await window.api.html.copyFile(mdPath, srcPath);
        } else {
          const buf = new Uint8Array(await file.arrayBuffer());
          saved = await window.api.html.saveData(mdPath, buf, file.name);
        }
        return { kind: 'html', text: Editor.htmlEmbedSnippet(saved.relPath) };
      }
      let saved;
      if (srcPath && isImage(srcPath)) {
        saved = await window.api.image.copyFile(mdPath, srcPath);
      } else {
        const buf = new Uint8Array(await file.arrayBuffer());
        saved = await window.api.image.saveData(mdPath, buf, file.type);
      }
      const alt = path.basename(saved.name).replace(/\.[^.]+$/, '');
      return { kind: 'image', text: `![${alt}](${saved.relPath})` };
    }

    async insertFiles(files, pos) {
      const mdPath = this.opts.getFilePath();
      if (!mdPath) {
        ME.toast('请先打开或新建一个 Markdown 文件再插入图片或 HTML', 'warn');
        return;
      }
      // 书签可在异步保存期间跟随文档变化
      const bookmark = this.cm.setBookmark(pos, { insertLeft: false });
      const parts = [];
      for (const file of files) {
        try {
          parts.push(await this.saveOne(mdPath, file));
        } catch (err) {
          ME.toast(`「${file.name}」保存失败：${err.message}`, 'error');
        }
      }
      const at = bookmark.find() || this.cm.getCursor();
      bookmark.clear();
      if (!parts.length) return;
      const htmlCount = parts.filter((p) => p.kind === 'html').length;
      const imgCount = parts.length - htmlCount;
      this.cm.setCursor(at);
      if (htmlCount) {
        // iframe 作为独立段落插入，前后空行，避免与正文粘连
        this.insertBlock(parts.map((p) => p.text).join('\n\n'));
      } else {
        const text = parts.map((p) => p.text).join('\n');
        this.cm.replaceRange(text, at);
        this.cm.setCursor({ line: at.line, ch: at.ch + text.length });
        this.cm.focus();
      }
      const msg = [imgCount ? `${imgCount} 张图片` : '', htmlCount ? `${htmlCount} 个 HTML 页面` : ''].filter(Boolean).join('、');
      ME.toast(`已插入 ${msg}`, 'success', 1600);
    }

    /** 兼容旧调用 */
    insertImages(files, pos) {
      return this.insertFiles(files, pos);
    }

    /* ---------------- 图片尺寸（预览区拖拽后写回） ---------------- */

    /**
     * @param {{src:string,index:number,count:number,width:?number,height:?number}} req
     * @returns {'resized'|'reset'|'unchanged'|'not-found'}
     */
    setImageSize({ src, index, count, width, height }) {
      const source = this.cm.getValue();
      const item = ME.imageSize.locate(source, src, index, count);
      if (!item) return 'not-found';
      const text = ME.imageSize.buildReplacement(item, width, height);
      if (text === item.raw) return 'unchanged';
      const from = this.cm.posFromIndex(item.start);
      const to = this.cm.posFromIndex(item.end);
      this.cm.replaceRange(text, from, to, '+imagesize');
      return width && height ? 'resized' : 'reset';
    }

    /* ---------------- 格式命令 ---------------- */

    wrap(before, after = before, placeholder = '') {
      const cm = this.cm;
      const sels = cm.listSelections();
      cm.operation(() => {
        const texts = cm.getSelections().map((t) => {
          if (t.startsWith(before) && t.endsWith(after) && t.length >= before.length + after.length) {
            return t.slice(before.length, t.length - after.length);
          }
          return before + (t || placeholder) + after;
        });
        cm.replaceSelections(texts, 'around');
        // 无选区时把光标放到占位文本上
        if (sels.length === 1 && sels[0].empty() && placeholder) {
          const c = cm.getCursor('from');
          cm.setSelection({ line: c.line, ch: c.ch + before.length }, { line: c.line, ch: c.ch + before.length + placeholder.length });
        }
      });
      cm.focus();
    }

    /* ---------------- 工具栏：块级格式 ---------------- */

    /** 选区覆盖的行（选区结束于行首时不含该行） */
    selectedLines() {
      const from = this.cm.getCursor('from');
      const to = this.cm.getCursor('to');
      let last = to.line;
      if (to.line > from.line && to.ch === 0) last--;
      return { first: from.line, last };
    }

    /** 标题：level 1-6；与当前级别相同或 level 为 0 时取消标题 */
    heading(level) {
      const cm = this.cm;
      if (this.inCodeBlock()) return;
      const { first, last } = this.selectedLines();
      cm.operation(() => {
        for (let l = first; l <= last; l++) {
          const line = cm.getLine(l);
          const m = /^( {0,3})(#{1,6})(?:[ \t]+|$)/.exec(line);
          const cur = m ? m[2].length : 0;
          const strip = m ? m[0].length : 0;
          const next = level && cur !== level ? '#'.repeat(level) + ' ' : '';
          if (first !== last && !line.trim()) continue;
          cm.replaceRange(next, { line: l, ch: 0 }, { line: l, ch: strip });
        }
      });
      cm.focus();
    }

    /** 列表：kind = 'ul' | 'ol'；选中的行都已是该类列表时取消，否则转换为该列表 */
    list(kind) {
      const cm = this.cm;
      if (this.inCodeBlock()) return;
      const { first, last } = this.selectedLines();
      const re = /^(\s*)([-*+]|\d{1,9}[.)])[ \t]+/;
      const lines = [];
      for (let l = first; l <= last; l++) lines.push(l);
      const targets = lines.filter((l) => first === last || cm.getLine(l).trim());
      const isKind = (l) => {
        const m = re.exec(cm.getLine(l));
        return m && (kind === 'ol' ? /\d/.test(m[2]) : !/\d/.test(m[2]));
      };
      const remove = targets.length > 0 && targets.every(isKind);
      cm.operation(() => {
        let n = 1;
        for (const l of targets) {
          const line = cm.getLine(l);
          const m = re.exec(line);
          const indent = m ? m[1] : /^\s*/.exec(line)[0];
          const strip = m ? m[0].length : indent.length;
          const mark = remove ? '' : kind === 'ol' ? `${n++}. ` : '- ';
          cm.replaceRange(indent + mark, { line: l, ch: 0 }, { line: l, ch: strip });
        }
      });
      cm.focus();
    }

    /** 核对清单：选中行转为「- [ ] 」（再次点击还原）；无选区时插入一个待办项 */
    checklist() {
      const cm = this.cm;
      if (this.inCodeBlock()) return;
      const { first, last } = this.selectedLines();
      if (!cm.getSelection()) {
        const range = this.insertBlock('- [ ] ');
        if (range) cm.setCursor(range.to);
        cm.focus();
        return;
      }
      const re = /^(\s*)(?:[-*+]|\d{1,9}[.)])[ \t]+(\[[ xX]\][ \t]+)?/;
      const isTask = (l) => /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\][ \t]+/.test(cm.getLine(l));
      const lines = [];
      for (let l = first; l <= last; l++) lines.push(l);
      const targets = lines.filter((l) => first === last || cm.getLine(l).trim());
      const remove = targets.length > 0 && targets.every(isTask);
      cm.operation(() => {
        for (const l of targets) {
          const line = cm.getLine(l);
          const m = re.exec(line);
          const indent = m ? m[1] : /^\s*/.exec(line)[0];
          const strip = m ? m[0].length : indent.length;
          cm.replaceRange(remove ? indent : `${indent}- [ ] `, { line: l, ch: 0 }, { line: l, ch: strip });
        }
      });
      cm.focus();
    }

    /** 代码块：有选中内容时包裹起来，否则插入空代码块并把光标放进去 */
    codeBlock(lang = '') {
      const cm = this.cm;
      const sel = cm.getSelection().replace(/\n+$/, '');
      const fence = /```/.test(sel) ? '````' : '```';
      const range = this.insertBlock(`${fence}${lang}\n${sel}\n${fence}`);
      if (!range) return;
      if (sel) cm.setCursor({ line: range.to.line, ch: range.to.ch });
      else cm.setCursor({ line: range.from.line + 1, ch: 0 });
      cm.focus();
    }

    /** 插入表格：rows 含表头；插入后选中第一个表头单元格便于直接改名 */
    insertTable(rows, cols) {
      rows = Math.max(2, Math.min(100, Math.floor(rows) || 2));
      cols = Math.max(1, Math.min(30, Math.floor(cols) || 1));
      const cells = [Array.from({ length: cols }, (_, c) => `列${c + 1}`)];
      for (let r = 1; r < rows; r++) cells.push(Array.from({ length: cols }, () => ''));
      const md = ME.tablePaste.toMarkdown({ cells, aligns: [], cols });
      const range = this.insertBlock(md);
      if (range) this.cm.setSelection({ line: range.from.line, ch: 2 }, { line: range.from.line, ch: 4 });
      this.cm.focus();
    }

    /** 插入网络图片：选中的文字作为图片说明 */
    insertImageUrl(url, alt) {
      const cm = this.cm;
      const sel = cm.getSelection();
      const text = Editor.escapeLinkText(sel && !sel.includes('\n') ? sel : alt || '图片');
      const href = String(url).trim().replace(/[ ()<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      cm.replaceSelection(`![${text}](${href})`, 'end');
      cm.focus();
    }

    /** 插入本地图片：复制到附件目录后插入相对路径 */
    async insertImagePaths(paths) {
      const mdPath = this.opts.getFilePath();
      if (!mdPath || !paths || !paths.length) return 0;
      const bookmark = this.cm.setBookmark(this.cm.getCursor('to'), { insertLeft: false });
      const snippets = [];
      for (const p of paths) {
        try {
          const saved = await window.api.image.copyFile(mdPath, p);
          const alt = Editor.escapeLinkText(path.basename(saved.name).replace(/\.[^.]+$/, ''));
          snippets.push(`![${alt}](${saved.relPath})`);
        } catch (err) {
          ME.toast(`「${path.basename(p)}」插入失败：${err.message}`, 'error');
        }
      }
      const at = bookmark.find() || this.cm.getCursor();
      bookmark.clear();
      if (!snippets.length) return 0;
      const text = snippets.join('\n');
      this.cm.setSelection(at, at);
      this.cm.replaceSelection(text, 'end');
      this.cm.focus();
      return snippets.length;
    }

    format(kind) {
      const cm = this.cm;
      switch (kind) {
        case 'bold':
          return this.wrap('**', '**', '粗体');
        case 'italic':
          return this.wrap('*', '*', '斜体');
        case 'code':
          return this.wrap('`', '`', 'code');
        case 'link': {
          const t = cm.getSelection();
          if (/^https?:\/\//.test(t)) cm.replaceSelection(`[](${t})`);
          else {
            cm.replaceSelection(`[${t || '链接文字'}](https://)`);
            const c = cm.getCursor();
            cm.setSelection({ line: c.line, ch: c.ch - 9 }, { line: c.line, ch: c.ch - 1 });
          }
          cm.focus();
          return;
        }
        case 'quote': {
          const from = cm.getCursor('from').line;
          const to = cm.getCursor('to').line;
          cm.operation(() => {
            for (let l = from; l <= to; l++) {
              const line = cm.getLine(l);
              if (line.startsWith('> ')) cm.replaceRange('', { line: l, ch: 0 }, { line: l, ch: 2 });
              else cm.replaceRange('> ', { line: l, ch: 0 });
            }
          });
          cm.focus();
          return;
        }
        default:
      }
    }

    exec(cmd) {
      this.cm.execCommand(cmd);
    }
  }

  ME.Editor = Editor;
  ME.FONT_STACKS = FONT_STACKS;
})();
