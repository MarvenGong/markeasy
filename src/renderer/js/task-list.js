/*
 * 核对清单（GFM 任务列表）：解析源码中的任务行，供预览勾选后精确写回。
 * 任务序号与 marked 的 checkbox 渲染顺序一致：跳过 front matter、围栏代码块与缩进代码块。
 */
(function () {
  'use strict';

  const ME = window.ME;

  const FENCE = /^ {0,3}(`{3,}|~{3,})/;
  const LIST_MARKER = /^\s*(?:[*+-]|\d{1,9}[.)])[ \t]+/;
  const TASK = /^(\s*)(?:[*+-]|\d{1,9}[.)])[ \t]+\[([ xX])\][ \t]+\S/;
  const QUOTE = /^ {0,3}>[ \t]?/;

  /**
   * 按出现顺序解析源码中的 GFM 任务行。
   * @returns {{index:number,line:number,checked:boolean,start:number,end:number}[]}
   *          line 为 0 基行号，start/end 为行内 [ ] / [x] 的列位置（供 CodeMirror replaceRange 使用）
   */
  function parse(source) {
    const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    const items = [];
    let fence = null;
    let inFront = false;
    let inList = false;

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

      const f = FENCE.exec(line);
      if (f) {
        if (!fence) fence = f[1];
        else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        continue;
      }
      if (fence) continue;

      // 去掉块引用前缀后再匹配任务行，同时保留原始行的列偏移
      let body = line;
      let offset = 0;
      let q;
      while ((q = QUOTE.exec(body))) {
        offset += q[0].length;
        body = body.slice(q[0].length);
      }

      const m = TASK.exec(body);
      if (m) {
        const indent = m[1].length;
        // 无列表上下文时，4 空格以上缩进属于缩进代码块，marked 不会渲染为任务列表
        if (indent >= 4 && !inList) {
          inList = false;
          continue;
        }
        const start = offset + m[0].indexOf('[');
        items.push({
          index: items.length,
          line: i,
          checked: m[2].toLowerCase() === 'x',
          start,
          end: start + 3
        });
        inList = true;
      } else if (LIST_MARKER.test(body)) {
        inList = true;
      } else if (!line.trim()) {
        inList = false;
      }
    }
    return items;
  }

  /** 在源码字符串中切换第 index 个任务的状态；返回 null 表示序号越界 */
  function toggle(source, index, checked) {
    const text = String(source || '').replace(/\r\n?/g, '\n');
    const item = parse(text)[index];
    if (!item) return null;
    const next = checked === undefined ? !item.checked : !!checked;
    const lines = text.split('\n');
    const before = lines[item.line];
    const after = before.slice(0, item.start) + (next ? '[x]' : '[ ]') + before.slice(item.end);
    lines[item.line] = after;
    return { content: lines.join('\n'), line: item.line, start: item.start, end: item.end, checked: next, changed: after !== before };
  }

  ME.taskList = { parse, toggle };
})();
