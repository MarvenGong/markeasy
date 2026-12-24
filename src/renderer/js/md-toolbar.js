/* 编辑器格式工具栏：代码块、标题、加粗、斜体、引用、链接、行内代码、列表、核对清单、图片、表格 */
(function () {
  'use strict';

  const ME = window.ME;

  const svg = (body) =>
    `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

  const ICONS = {
    quote: svg('<path d="M7 7h4v4c0 3-1.5 5-4 6M15 7h4v4c0 3-1.5 5-4 6"/>'),
    link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
    code: svg('<path d="M9 8l-4 4 4 4M15 8l4 4-4 4M13 6l-2 12"/>'),
    ul: svg('<path d="M10 6h10M10 12h10M10 18h10"/><circle cx="5" cy="6" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="5" cy="18" r="1.2" fill="currentColor"/>'),
    ol: svg('<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 5l1.5-1v5M4 14.5c0-.8.7-1.5 1.5-1.5S7 13.6 7 14.3c0 1-3 2-3 3.7h3" stroke-width="1.5"/>'),
    task: svg('<circle cx="5.5" cy="6.5" r="2.3"/><path d="M4.4 6.5l0.8 0.8 1.5-1.6"/><path d="M11 6.5h9"/><circle cx="5.5" cy="16.5" r="2.3"/><path d="M11 16.5h9"/>'),
    image: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 9"/>'),
    table: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/>'),
    caret: '<svg class="tb-caret" viewBox="0 0 10 10" width="8" height="8"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  /** 代码块语言（值需为 highlight.js 可识别的名称） */
  const LANGS = [
    ['', '纯文本'],
    ['javascript', 'JavaScript'],
    ['typescript', 'TypeScript'],
    ['python', 'Python'],
    ['java', 'Java'],
    ['go', 'Go'],
    ['cpp', 'C++'],
    ['c', 'C'],
    ['csharp', 'C#'],
    ['php', 'PHP'],
    ['rust', 'Rust'],
    ['bash', 'Shell'],
    ['sql', 'SQL'],
    ['json', 'JSON'],
    ['yaml', 'YAML'],
    ['xml', 'HTML / XML'],
    ['css', 'CSS'],
    ['markdown', 'Markdown']
  ];

  const GRID_ROWS = 8;
  const GRID_COLS = 10;

  class MdToolbar {
    /**
     * @param {HTMLElement} el
     * @param {{editor: object, pickImages: Function, canEdit: Function}} opts
     */
    constructor(el, opts) {
      this.el = el;
      this.opts = opts;
      this.editor = opts.editor;
      this.pop = null;
      this.popFor = null;
      this.render();

      // 点击按钮不抢走编辑器焦点和选区
      el.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) e.preventDefault();
      });
      el.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-act]');
        if (!btn || btn.disabled) return;
        this.run(btn.dataset.act, btn);
      });
      document.addEventListener('mousedown', (e) => {
        if (this.pop && !this.pop.contains(e.target) && !(this.popFor && this.popFor.contains(e.target))) this.closePop();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.pop) {
          e.preventDefault();
          this.closePop(true);
        }
      });
      window.addEventListener('resize', () => this.closePop());
    }

    render() {
      const b = (act, html, title, shortcut, extra = '') =>
        `<button type="button" class="tb-btn${extra}" data-act="${act}" title="${title}"${shortcut ? ` data-shortcut="${shortcut}"` : ''}>${html}</button>`;
      const sep = '<span class="tb-sep"></span>';
      this.el.innerHTML = [
        b('codeblock', '<span class="tb-text">+代码</span>' + ICONS.caret, '插入代码块（选择语言）', '', ' tb-wide'),
        sep,
        b('heading', '<span class="tb-glyph tb-h">H</span>' + ICONS.caret, '标题', ''),
        b('bold', '<span class="tb-glyph tb-b">B</span>', '加粗', 'Mod+B'),
        b('italic', '<span class="tb-glyph tb-i">I</span>', '斜体', 'Mod+I'),
        b('quote', ICONS.quote, '引用', 'Mod+/'),
        b('link', ICONS.link, '链接', 'Mod+K'),
        b('code', ICONS.code, '行内代码', 'Mod+E'),
        sep,
        b('ul', ICONS.ul, '无序列表', ''),
        b('ol', ICONS.ol, '有序列表', ''),
        b('task', ICONS.task, '制作核对清单', ''),
        sep,
        b('image', ICONS.image + ICONS.caret, '插入图片（本地 / 网络地址）', ''),
        b('table', ICONS.table + ICONS.caret, '插入表格（选择行数和列数）', '')
      ].join('');
      ME.localizePlatform(this.el);
    }

    setEnabled(on) {
      this.el.classList.toggle('disabled', !on);
      this.el.querySelectorAll('button').forEach((x) => (x.disabled = !on));
      if (!on) this.closePop();
    }

    run(act, btn) {
      const ed = this.editor;
      switch (act) {
        case 'bold':
        case 'italic':
        case 'code':
        case 'link':
        case 'quote':
          this.closePop();
          return ed.format(act);
        case 'ul':
        case 'ol':
          this.closePop();
          return ed.list(act);
        case 'task':
          this.closePop();
          return ed.checklist();
        case 'heading':
          return this.togglePop(btn, () => this.headingMenu());
        case 'codeblock':
          return this.togglePop(btn, () => this.codeMenu());
        case 'image':
          return this.togglePop(btn, () => this.imageMenu());
        case 'table':
          return this.togglePop(btn, () => this.tablePicker());
        default:
      }
    }

    /* ---------------- 弹出层 ---------------- */

    togglePop(btn, build) {
      if (this.popFor === btn) return this.closePop();
      this.closePop();
      const pop = build();
      pop.classList.add('tb-pop');
      document.body.appendChild(pop);
      const r = btn.getBoundingClientRect();
      const left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8));
      pop.style.left = `${left}px`;
      pop.style.top = `${r.bottom + 4}px`;
      btn.classList.add('open');
      this.pop = pop;
      this.popFor = btn;
      const focus = pop.querySelector('[data-autofocus]');
      if (focus) focus.focus();
    }

    closePop(refocus = false) {
      if (!this.pop) return;
      this.pop.remove();
      if (this.popFor) this.popFor.classList.remove('open');
      this.pop = null;
      this.popFor = null;
      if (refocus) this.editor.focus();
    }

    menu(items) {
      const el = document.createElement('div');
      el.className = 'tb-menu';
      el.setAttribute('role', 'menu');
      for (const it of items) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'tb-menu-item' + (it.cls ? ' ' + it.cls : '');
        row.setAttribute('role', 'menuitem');
        row.innerHTML = it.html;
        row.addEventListener('mousedown', (e) => e.preventDefault());
        row.addEventListener('click', () => {
          this.closePop();
          it.run();
        });
        el.appendChild(row);
      }
      return el;
    }

    headingMenu() {
      const items = [1, 2, 3, 4, 5, 6].map((n) => ({
        html: `<span class="tb-hn tb-h${n}">标题 ${n}</span><span class="tb-hint">${'#'.repeat(n)}</span>`,
        run: () => this.editor.heading(n)
      }));
      items.push({ html: '<span>正文</span><span class="tb-hint">取消标题</span>', cls: 'tb-menu-sep', run: () => this.editor.heading(0) });
      return this.menu(items);
    }

    codeMenu() {
      const el = this.menu(LANGS.map(([v, label]) => ({ html: `<span>${label}</span><span class="tb-hint">${v || ''}</span>`, run: () => this.editor.codeBlock(v) })));
      el.classList.add('tb-menu-code');
      // 语言列表在弹层内滚动，底部的自定义输入始终可见
      const items = Array.from(el.querySelectorAll('.tb-menu-item'));
      const box = document.createElement('div');
      box.className = 'tb-menu';
      items.forEach((it) => box.appendChild(it));
      el.prepend(box);
      const form = document.createElement('form');
      form.className = 'tb-custom';
      form.innerHTML = '<input type="text" placeholder="其他语言，如 kotlin" spellcheck="false" /><button type="submit" class="btn">插入</button>';
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const v = form.querySelector('input').value.trim().replace(/\s+/g, '');
        this.closePop();
        this.editor.codeBlock(v);
      });
      el.appendChild(form);
      return el;
    }

    imageMenu() {
      return this.menu([
        { html: `${ICONS.image}<span>本地图片…</span><span class="tb-hint">复制到附件目录</span>`, run: () => this.insertLocalImages() },
        { html: `${ICONS.link}<span>网络图片地址…</span><span class="tb-hint">https://</span>`, run: () => this.insertImageUrl() }
      ]);
    }

    async insertLocalImages() {
      if (!this.opts.canEdit()) return;
      const paths = await this.opts.pickImages();
      if (!paths || !paths.length) return this.editor.focus();
      const n = await this.editor.insertImagePaths(paths);
      if (n) ME.toast(`已插入 ${n} 张图片`, 'success', 1600);
    }

    async insertImageUrl() {
      if (!this.opts.canEdit()) return;
      let clip = '';
      try {
        clip = (await window.api.clipboard.readText()).trim();
      } catch (_) {}
      const url = await ME.prompt({
        title: '插入网络图片',
        desc: '粘贴图片地址（http:// 或 https:// 开头）',
        value: /^https?:\/\/\S+$/i.test(clip) ? clip : '',
        placeholder: 'https://example.com/image.png',
        okText: '插入',
        selectBase: false,
        validate: (v) => (!v ? '请输入图片地址' : /^https?:\/\/\S+$/i.test(v) ? '' : '请输入以 http:// 或 https:// 开头的地址')
      });
      if (!url) return this.editor.focus();
      let alt = '';
      try {
        alt = decodeURIComponent(new URL(url).pathname.split('/').pop() || '').replace(/\.[^.]+$/, '');
      } catch (_) {}
      this.editor.insertImageUrl(url, alt);
    }

    tablePicker() {
      const el = document.createElement('div');
      el.className = 'tb-table';
      const grid = document.createElement('div');
      grid.className = 'tb-grid';
      grid.style.gridTemplateColumns = `repeat(${GRID_COLS}, 18px)`;
      for (let r = 1; r <= GRID_ROWS; r++) {
        for (let c = 1; c <= GRID_COLS; c++) {
          const cell = document.createElement('i');
          cell.dataset.r = r;
          cell.dataset.c = c;
          grid.appendChild(cell);
        }
      }
      const label = document.createElement('div');
      label.className = 'tb-table-label';
      const form = document.createElement('form');
      form.className = 'tb-custom tb-table-form';
      form.innerHTML =
        '<label><input type="number" name="rows" min="2" max="100" value="3" /> 行</label>' +
        '<span>×</span>' +
        '<label><input type="number" name="cols" min="1" max="30" value="3" /> 列</label>' +
        '<button type="submit" class="btn">插入</button>';
      const setSize = (r, c) => {
        grid.querySelectorAll('i').forEach((x) => x.classList.toggle('on', +x.dataset.r <= r && +x.dataset.c <= c));
        label.textContent = r ? `${r} 行 × ${c} 列（含表头）` : '选择表格大小（含表头）';
      };
      setSize(0, 0);
      grid.addEventListener('mouseover', (e) => {
        const cell = e.target.closest('i');
        if (!cell) return;
        setSize(+cell.dataset.r, +cell.dataset.c);
        form.rows.value = cell.dataset.r;
        form.cols.value = cell.dataset.c;
      });
      grid.addEventListener('mouseleave', () => setSize(0, 0));
      grid.addEventListener('mousedown', (e) => e.preventDefault());
      grid.addEventListener('click', (e) => {
        const cell = e.target.closest('i');
        if (!cell) return;
        const r = Math.max(2, +cell.dataset.r);
        this.closePop();
        this.editor.insertTable(r, +cell.dataset.c);
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const r = parseInt(form.rows.value, 10);
        const c = parseInt(form.cols.value, 10);
        this.closePop();
        this.editor.insertTable(r, c);
      });
      el.append(label, grid, form);
      return el;
    }
  }

  ME.MdToolbar = MdToolbar;
})();
