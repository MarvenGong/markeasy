/* 标签页栏：多文件同时打开，类似浏览器标签页 */
(function () {
  'use strict';

  const ME = window.ME;

  class TabBar {
    /**
     * @param {HTMLElement} root  #tabbar
     * @param {{onActivate:Function, onClose:Function, onContextMenu:Function, onReorder:Function}} opts
     */
    constructor(root, opts) {
      this.root = root;
      this.opts = opts;
      this.scroller = root.querySelector('.tabs-scroll');
      this.list = root.querySelector('.tabs');
      this.moreBtn = root.querySelector('.tabs-more');
      this.menu = root.querySelector('.tabs-menu');
      this.els = new Map(); // id → 元素
      this.activeId = null;
      this.items = [];
      this.dragId = null;

      // 点击：激活 / 关闭
      this.list.addEventListener('click', (e) => {
        const tab = e.target.closest('.tab');
        if (!tab) return;
        const id = Number(tab.dataset.id);
        if (e.target.closest('.tab-close')) this.opts.onClose(id);
        else this.opts.onActivate(id);
      });
      // 中键关闭
      this.list.addEventListener('mousedown', (e) => {
        if (e.button === 1) e.preventDefault(); // 阻止中键自动滚动
      });
      this.list.addEventListener('auxclick', (e) => {
        if (e.button !== 1) return;
        const tab = e.target.closest('.tab');
        if (tab) this.opts.onClose(Number(tab.dataset.id));
      });
      this.list.addEventListener('contextmenu', (e) => {
        const tab = e.target.closest('.tab');
        if (!tab) return;
        e.preventDefault();
        this.opts.onContextMenu(Number(tab.dataset.id));
      });

      // 横向滚动：竖向滚轮转为横向，触控板横向手势保持原样
      this.scroller.addEventListener(
        'wheel',
        (e) => {
          if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
          e.preventDefault();
          this.scroller.scrollLeft += e.deltaY;
        },
        { passive: false }
      );
      this.scroller.addEventListener('scroll', () => this.updateOverflow());
      new ResizeObserver(() => this.updateOverflow()).observe(this.scroller);

      // 拖动排序
      this.list.addEventListener('dragstart', (e) => {
        const tab = e.target.closest('.tab');
        if (!tab) return;
        this.dragId = Number(tab.dataset.id);
        tab.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-markeasy-tab', String(this.dragId));
      });
      this.list.addEventListener('dragover', (e) => {
        if (this.dragId === null) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        this.markDrop(e);
      });
      this.list.addEventListener('dragleave', (e) => {
        if (!this.list.contains(e.relatedTarget)) this.clearDrop();
      });
      this.list.addEventListener('drop', (e) => {
        if (this.dragId === null) return;
        e.preventDefault();
        e.stopPropagation();
        const index = this.dropIndex(e);
        const id = this.dragId;
        this.endDrag();
        if (index !== null) this.opts.onReorder(id, index);
      });
      this.list.addEventListener('dragend', () => this.endDrag());

      // 从文件树把 Markdown 文件拖到标签栏：在新标签中打开
      const treeItem = (e) => {
        const type = ME.FileTree && ME.FileTree.DRAG_TYPE;
        if (!type || !Array.from(e.dataTransfer.types || []).includes(type)) return null;
        try {
          return JSON.parse(e.dataTransfer.getData(type)) || {};
        } catch (_) {
          return {};
        }
      };
      this.root.addEventListener('dragover', (e) => {
        if (this.dragId !== null || !treeItem(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        this.root.classList.add('drop-target');
      });
      this.root.addEventListener('dragleave', (e) => {
        if (!this.root.contains(e.relatedTarget)) this.root.classList.remove('drop-target');
      });
      this.root.addEventListener('drop', (e) => {
        this.root.classList.remove('drop-target');
        if (this.dragId !== null) return;
        const item = treeItem(e);
        if (!item) return;
        e.preventDefault();
        if (item.kind === 'markdown' && item.path && this.opts.onDropFile) this.opts.onDropFile(item.path);
      });

      // 所有标签页下拉列表
      this.moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleMenu();
      });
      this.menu.addEventListener('click', (e) => {
        const item = e.target.closest('[data-id]');
        if (!item) return;
        this.hideMenu();
        this.opts.onActivate(Number(item.dataset.id));
      });
      document.addEventListener('mousedown', (e) => {
        if (!this.menu.hidden && !this.menu.contains(e.target) && e.target !== this.moreBtn) this.hideMenu();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.hideMenu();
      });
    }

    /**
     * @param {Array<{id:number,name:string,hint:string,title:string,dirty:boolean,missing:boolean}>} items
     * @param {number|null} activeId
     */
    render(items, activeId) {
      this.items = items;
      const prevActive = this.activeId;
      this.activeId = activeId;
      this.root.hidden = items.length === 0;
      const keep = new Set(items.map((t) => t.id));
      for (const [id, el] of this.els) {
        if (!keep.has(id)) {
          el.remove();
          this.els.delete(id);
        }
      }
      items.forEach((t, i) => {
        let el = this.els.get(t.id);
        if (!el) {
          el = this.create(t.id);
          this.els.set(t.id, el);
        }
        el.querySelector('.tab-name').textContent = t.name;
        el.querySelector('.tab-hint').textContent = t.hint || '';
        el.title = t.title + (t.missing ? '（文件已被移动或删除）' : t.dirty ? '（未保存）' : '');
        el.classList.toggle('active', t.id === activeId);
        el.classList.toggle('dirty', !!t.dirty);
        el.classList.toggle('missing', !!t.missing);
        el.setAttribute('aria-selected', String(t.id === activeId));
        el.querySelector('.tab-close').title = t.dirty ? '未保存，点击关闭' : '关闭';
        if (this.list.children[i] !== el) this.list.insertBefore(el, this.list.children[i] || null);
      });
      if (!this.menu.hidden) this.renderMenu();
      requestAnimationFrame(() => {
        this.updateOverflow();
        if (activeId !== null && activeId !== prevActive) this.reveal(activeId);
      });
    }

    create(id) {
      const el = document.createElement('div');
      el.className = 'tab';
      el.dataset.id = String(id);
      el.setAttribute('role', 'tab');
      el.draggable = true;
      el.innerHTML =
        '<span class="tab-name"></span><span class="tab-hint"></span>' +
        '<button type="button" class="tab-close" tabindex="-1" aria-label="关闭"><i class="tab-dot"></i><i class="tab-x">×</i></button>';
      return el;
    }

    /** 让指定标签完整出现在可视区域（只滚动标签栏，不影响页面其它部分） */
    reveal(id) {
      const el = this.els.get(id);
      if (!el) return;
      const sc = this.scroller;
      const pad = 24;
      const left = el.offsetLeft;
      const right = left + el.offsetWidth;
      if (left - pad < sc.scrollLeft) sc.scrollLeft = Math.max(0, left - pad);
      else if (right + pad > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = right + pad - sc.clientWidth;
    }

    updateOverflow() {
      const sc = this.scroller;
      const overflow = sc.scrollWidth > sc.clientWidth + 1;
      this.root.classList.toggle('overflow', overflow);
      this.root.classList.toggle('can-left', overflow && sc.scrollLeft > 1);
      this.root.classList.toggle('can-right', overflow && sc.scrollLeft + sc.clientWidth < sc.scrollWidth - 1);
      if (!overflow) this.hideMenu();
    }

    /* ---------------- 拖动排序 ---------------- */

    dropIndex(e) {
      const tabs = Array.from(this.list.children);
      for (let i = 0; i < tabs.length; i++) {
        const r = tabs[i].getBoundingClientRect();
        if (e.clientX < r.left + r.width / 2) return i;
      }
      return tabs.length;
    }

    markDrop(e) {
      const idx = this.dropIndex(e);
      const tabs = Array.from(this.list.children);
      tabs.forEach((t, i) => {
        t.classList.toggle('drop-before', i === idx);
        t.classList.toggle('drop-after', idx === tabs.length && i === tabs.length - 1);
      });
      // 拖到边缘时自动滚动
      const r = this.scroller.getBoundingClientRect();
      if (e.clientX < r.left + 30) this.scroller.scrollLeft -= 12;
      else if (e.clientX > r.right - 30) this.scroller.scrollLeft += 12;
    }

    clearDrop() {
      this.list.querySelectorAll('.drop-before, .drop-after').forEach((t) => t.classList.remove('drop-before', 'drop-after'));
    }

    endDrag() {
      this.clearDrop();
      this.list.querySelectorAll('.dragging').forEach((t) => t.classList.remove('dragging'));
      this.dragId = null;
    }

    /* ---------------- 下拉列表 ---------------- */

    renderMenu() {
      this.menu.replaceChildren(
        ...this.items.map((t) => {
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'tabs-menu-item' + (t.id === this.activeId ? ' active' : '') + (t.dirty ? ' dirty' : '') + (t.missing ? ' missing' : '');
          row.dataset.id = String(t.id);
          row.title = t.title;
          const name = document.createElement('span');
          name.className = 'tmi-name';
          name.textContent = t.name;
          const hint = document.createElement('span');
          hint.className = 'tmi-hint';
          hint.textContent = t.hint || '';
          const dot = document.createElement('i');
          dot.className = 'tmi-dot';
          row.append(dot, name, hint);
          return row;
        })
      );
    }

    toggleMenu() {
      if (this.menu.hidden) {
        this.renderMenu();
        this.menu.hidden = false;
        const active = this.menu.querySelector('.active');
        if (active) active.scrollIntoView({ block: 'nearest' });
      } else this.hideMenu();
    }

    hideMenu() {
      this.menu.hidden = true;
    }
  }

  ME.TabBar = TabBar;
})();
