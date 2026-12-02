/*
 * 预览区表格编辑：定位源码中的 Markdown 表格 + 在预览表格上直接编辑
 *
 * 源码定位与 marked 的 GFM 表格规则保持一致：表头 + 分隔行 + 若干数据行。
 * 表格 ID 由 marked 渲染时写入 data-md-table，编辑时再按 ID 找到对应的源码块。
 */
(function () {
  'use strict';

  const ME = window.ME;

  /** 位置 i 的反斜杠是否为奇数个（即被转义） */
  function escapedAt(s, i) {
    let n = 0;
    while (i - n - 1 >= 0 && s[i - n - 1] === '\\') n++;
    return n % 2 === 1;
  }

  /** 拆分一行 Markdown 表格；没有未转义的竖线时返回 null */
  function splitRow(line) {
    const s = String(line == null ? '' : line).replace(/\r$/, '').trim();
    if (!s.includes('|')) return null;
    let expanded = '';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '|' && !escapedAt(s, i)) expanded += ' | ';
      else expanded += ch;
    }
    const cells = expanded.split(' | ');
    if (!cells[0].trim()) cells.shift();
    if (cells.length && !cells[cells.length - 1].trim()) cells.pop();
    return cells.map((c) => c.trim().replace(/\\\|/g, '|'));
  }

  /** 分隔行 → 每列的对齐方式；不是分隔行时返回 null */
  function delimiterAlign(cells) {
    if (!cells || !cells.length) return null;
    const aligns = [];
    for (const c of cells) {
      const t = c.trim();
      if (!/^:?-+:?$/.test(t)) return null;
      const left = t.startsWith(':');
      const right = t.endsWith(':');
      aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : '');
    }
    return aligns;
  }

  function normalizeRow(cells, cols) {
    const row = Array.from({ length: cols }, (_, i) => (cells[i] === undefined ? '' : cells[i]));
    return row.map((c) => String(c).replace(/<br\s*\/?>/gi, '\n'));
  }

  /**
   * 解析源码中的所有 GFM 表格块（跳过 front matter、围栏代码块与引用块）。
   * @returns {{start:number,end:number,rows:string[][],aligns:string[],cols:number}[]}
   */
  function parse(source) {
    const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let fence = null;
    let inFront = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i === 0 && line.trim() === '---') {
        inFront = true;
        continue;
      }
      if (inFront) {
        if (line.trim() === '---') inFront = false;
        continue;
      }
      const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (f) {
        if (!fence) fence = f[1];
        else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        continue;
      }
      if (fence || /^\s{0,3}>/.test(line) || !line.trim()) continue;

      const header = splitRow(line);
      if (!header) continue;
      const aligns = delimiterAlign(splitRow(lines[i + 1] || ''));
      if (!aligns || aligns.length !== header.length) continue;

      const rows = [normalizeRow(header, header.length)];
      let end = i + 1;
      while (end + 1 < lines.length && lines[end + 1].trim()) {
        const row = splitRow(lines[end + 1]);
        if (!row) break;
        rows.push(normalizeRow(row, header.length));
        end++;
      }
      blocks.push({ start: i, end, rows, aligns, cols: header.length });
      i = end;
    }
    return blocks;
  }

  /** 表格工具栏按钮：act / 文案 / 提示 */
  const ACTIONS = [
    ['append-row', '＋行', '在表格末尾添加一行'],
    ['append-col', '＋列', '在表格末尾添加一列'],
    ['row-above', '↑行', '在当前行上方插入一行'],
    ['row-below', '↓行', '在当前行下方插入一行'],
    ['col-left', '←列', '在当前列左侧插入一列'],
    ['col-right', '→列', '在当前列右侧插入一列'],
    ['delete-row', '删行', '删除当前行（表头不可删）'],
    ['delete-col', '删列', '删除当前列']
  ];

  class TableEditor {
    /**
     * @param {HTMLElement} scroller 预览滚动容器（工具栏挂在它上面，不参与内容渲染）
     * @param {{onEdit:Function,onWarn:Function}} opts
     */
    constructor(scroller, opts) {
      this.scroller = scroller;
      this.opts = opts;
      this.blocks = [];
      this.enabled = false;
      this.target = null; // {table, cell}
      this.bar = document.createElement('div');
      this.bar.className = 'table-edit-bar';
      this.bar.hidden = true;
      for (const [act, text, title] of ACTIONS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.act = act;
        btn.textContent = text;
        btn.title = title;
        btn.setAttribute('aria-label', title);
        this.bar.appendChild(btn);
      }
      scroller.appendChild(this.bar);
      // 保住预览表格的焦点（contenteditable 在 mousedown 时会失焦）
      this.bar.addEventListener('mousedown', (e) => e.preventDefault());
      this.bar.addEventListener('click', (e) => this.onAction(e));
      scroller.addEventListener('mouseover', (e) => this.onHover(e));
      scroller.addEventListener('mouseout', (e) => this.onOut(e));
      scroller.addEventListener('focusin', (e) => this.onFocus(e));
      scroller.addEventListener('focusout', (e) => this.onBlur(e));
      scroller.addEventListener('keydown', (e) => this.onKey(e));
    }

    setEnabled(on) {
      const next = !!on;
      if (this.enabled === next) return;
      this.enabled = next;
      this.refresh(this.blocks);
    }

    /** 每次预览渲染后重新标记可编辑表格 */
    refresh(blocks) {
      this.blocks = blocks || [];
      if (this.cell && !this.cell.isConnected) this.clearTarget();
      this.scroller.querySelectorAll('table[data-md-table]').forEach((table) => {
        const idx = Number(table.dataset.mdTable);
        const block = this.blocks[idx];
        const rows = Array.from(table.rows);
        const cols = rows[0] ? rows[0].cells.length : 0;
        const ok = !!(
          this.enabled &&
          block &&
          rows.length === block.rows.length &&
          cols === block.cols &&
          /^\d+:\d+$/.test(table.dataset.mdShape || '') &&
          table.dataset.mdShape === `${block.rows.length - 1}:${cols}`
        );
        table.dataset.tableEditable = ok ? '1' : '0';
        table.classList.toggle('table-editable', ok);
        rows.forEach((tr, r) => {
          Array.from(tr.cells).forEach((cell, c) => {
            cell.dataset.row = String(r);
            cell.dataset.col = String(c);
            cell.contentEditable = ok ? 'true' : 'false';
          });
        });
      });
      if (!this.enabled) this.hide();
    }

    cellInfo(cell) {
      if (!cell || !cell.isConnected) return null;
      const table = cell.closest('table[data-md-table]');
      if (!table || table.dataset.tableEditable !== '1') return null;
      const block = this.blocks[Number(table.dataset.mdTable)];
      if (!block) return null;
      return { table, cell, block, row: Number(cell.dataset.row), col: Number(cell.dataset.col) };
    }

    setTarget(table, cell, remember = true) {
      if (this.table && this.table !== table) {
        this.table.querySelectorAll('.active-cell, .active-row, .active-col').forEach((c) => c.classList.remove('active-cell', 'active-row', 'active-col'));
      }
      this.table = table;
      this.cell = cell;
      if (remember && this.lastCell !== cell) {
        this.lastCell = cell;
        cell._mdOrig = cell.innerText;
      }
      table.querySelectorAll('.active-cell, .active-row, .active-col').forEach((c) => c.classList.remove('active-cell', 'active-row', 'active-col'));
      table.querySelectorAll('tr').forEach((tr) => {
        Array.from(tr.cells).forEach((c) => {
          if (c === cell) c.classList.add('active-cell');
          else if (c.cellIndex === cell.cellIndex) c.classList.add('active-col');
          else if (c.parentElement === cell.parentElement) c.classList.add('active-row');
        });
      });
      this.placeBar(table);
    }

    placeBar(table) {
      const r = table.getBoundingClientRect();
      const p = this.scroller.getBoundingClientRect();
      this.bar.hidden = false;
      const left = Math.max(8, r.left - p.left + this.scroller.scrollLeft);
      let top = r.top - p.top + this.scroller.scrollTop - this.bar.offsetHeight - 6;
      if (top < this.scroller.scrollTop + 4) top = r.bottom - p.top + this.scroller.scrollTop + 6;
      this.bar.style.left = left + 'px';
      this.bar.style.top = top + 'px';
    }

    hide() {
      this.bar.hidden = true;
      this.clearTarget();
    }

    clearTarget() {
      if (this.table) this.table.querySelectorAll('.active-cell, .active-row, .active-col').forEach((c) => c.classList.remove('active-cell', 'active-row', 'active-col'));
      this.table = null;
      this.cell = null;
      this.lastCell = null;
    }

    onHover(e) {
      if (!this.enabled) return;
      const cell = e.target.closest && e.target.closest('td, th');
      if (!cell) return;
      if (this.cell && document.activeElement === this.cell && this.cell !== cell) return;
      if (this.cellInfo(cell)) this.setTarget(cell.closest('table'), cell, false);
    }

    onOut(e) {
      if (!this.enabled) return;
      const next = e.relatedTarget;
      if (next && (this.bar.contains(next) || (next.closest && next.closest('table[data-table-editable="1"]')))) return;
      if (document.activeElement && this.scroller.contains(document.activeElement) && document.activeElement.matches('td, th')) return;
      this.bar.hidden = true;
    }

    onFocus(e) {
      if (!this.enabled || !e.target.matches || !e.target.matches('td, th')) return;
      const info = this.cellInfo(e.target);
      if (info) this.setTarget(info.table, info.cell);
    }

    /** 单元格失焦时把改动写回源码；未改动则不写 */
    onBlur(e) {
      if (!e.target.matches || !e.target.matches('td, th')) return;
      const info = this.cellInfo(e.target);
      if (!info) return;
      const text = info.cell.innerText.replace(/\n$/, '');
      if (text !== info.cell._mdOrig) this.commit(info, text);
    }

    onKey(e) {
      if (!this.enabled || !e.target.matches || !e.target.matches('td, th')) return;
      const info = this.cellInfo(e.target);
      if (!info) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const text = info.cell.innerText.replace(/\n$/, '');
        if (text !== info.cell._mdOrig) this.commit(info, text);
        info.cell.blur();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const text = info.cell.innerText.replace(/\n$/, '');
        if (text !== info.cell._mdOrig) this.commit(info, text);
        const table = info.table;
        const cells = Array.from(table.querySelectorAll('tr > td, tr > th'));
        const at = cells.indexOf(info.cell);
        const next = cells[(at + (e.shiftKey ? -1 + cells.length : 1)) % cells.length];
        if (next) {
          next.focus();
          this.setTarget(table, next);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        info.cell.innerText = info.cell._mdOrig == null ? '' : info.cell._mdOrig;
        info.cell.blur();
      }
    }

    /** 单个单元格改动：其余单元格沿用源码原文，避免丢失 Markdown 格式 */
    commit(info, text) {
      const rows = info.block.rows.map((r) => r.slice());
      rows[info.row][info.col] = text;
      info.cell._mdOrig = text;
      this.opts.onEdit({ index: Number(info.table.dataset.mdTable), block: info.block, rows, aligns: info.block.aligns.slice(), focus: { row: info.row, col: info.col } });
    }

    onAction(e) {
      const btn = e.target.closest('button[data-act]');
      if (!btn || !this.enabled) return;
      const info = this.cellInfo(this.cell);
      if (!info) return;
      // 结构变动前先带上正在编辑的单元格内容，只写回一次源码
      const text = info.cell.innerText.replace(/\n$/, '');
      const rows = info.block.rows.map((r) => r.slice());
      const aligns = info.block.aligns.slice();
      if (text !== info.cell._mdOrig) rows[info.row][info.col] = text;
      const { row, col } = info;
      const blank = () => new Array(rows[0].length).fill('');
      const cols = () => rows[0].length;
      let focus = { row, col };
      let warn = '';
      switch (btn.dataset.act) {
        case 'append-row':
          rows.push(blank());
          focus = { row: rows.length - 1, col };
          break;
        case 'append-col':
          rows.forEach((r) => r.push(''));
          aligns.push('');
          focus = { row, col: cols() - 1 };
          break;
        case 'row-above':
          rows.splice(row, 0, blank());
          focus = { row, col };
          break;
        case 'row-below':
          rows.splice(row + 1, 0, blank());
          focus = { row: row + 1, col };
          break;
        case 'col-left':
          rows.forEach((r) => r.splice(col, 0, ''));
          aligns.splice(col, 0, '');
          focus = { row, col };
          break;
        case 'col-right':
          rows.forEach((r) => r.splice(col + 1, 0, ''));
          aligns.splice(col + 1, 0, '');
          focus = { row, col: col + 1 };
          break;
        case 'delete-row':
          if (row === 0) warn = '表头不能删除';
          else if (rows.length <= 1) warn = '表格至少保留一行';
          else {
            rows.splice(row, 1);
            focus = { row: Math.min(row, rows.length - 1), col };
          }
          break;
        case 'delete-col':
          if (cols() <= 1) warn = '表格至少保留一列';
          else {
            rows.forEach((r) => r.splice(col, 1));
            aligns.splice(col, 1);
            focus = { row, col: Math.min(col, cols() - 1) };
          }
          break;
        default:
          return;
      }
      if (warn) {
        if (this.opts.onWarn) this.opts.onWarn(warn);
        return;
      }
      this.opts.onEdit({ index: Number(info.table.dataset.mdTable), block: info.block, rows, aligns, focus });
    }
  }

  ME.tableEdit = { parse, splitRow, delimiterAlign };
  ME.TableEditor = TableEditor;
  ME.TABLE_ACTIONS = ACTIONS;
})();
