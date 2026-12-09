'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULT_SETTINGS = Object.freeze({
  // 外观
  theme: 'system', // system | light | dark
  editorFontSize: 15,
  previewFontSize: 16,
  editorFontFamily: 'mono', // mono | system | serif
  previewFontFamily: 'system', // system | serif
  lineHeight: 1.7,
  previewWidth: 'normal', // normal(860px) | wide(1200px) | full
  previewBreaks: true, // 单个换行在预览中显示为换行（false 为 CommonMark 标准：需空一行才分段）
  codeTheme: 'github', // 代码块高亮主题，见 renderer/js/code-theme.js
  // 编辑器
  showFormatToolbar: true, // 编辑区上方的格式工具栏
  lineNumbers: false,
  lineWrapping: true,
  tabSize: 2,
  autoSave: true,
  autoSaveDelay: 1000,
  syncScroll: true,
  pasteTableAsMarkdown: true,
  // 文件
  imageFolder: 'assets',
  showHiddenFiles: false,
  showAllFiles: false,
  // 文件树排序：ctimeDesc（默认，新创建的在前）| ctimeAsc | nameAsc | nameDesc
  treeSort: 'ctimeDesc',
  // 界面状态（自动记忆）
  viewMode: 'split', // edit | split | preview
  splitRatio: 0.5, // 拆分视图中编辑区占比（0.2 ~ 0.8）
  sidebarVisible: true,
  sidebarWidth: 260,
  lastFolder: null,
  lastFile: null, // 当前激活的标签页
  openFiles: [], // 打开的标签页（按顺序）
  expandedDirs: [],
  settingsTab: 'appearance'
});

class SettingsStore {
  constructor() {
    this.file = path.join(app.getPath('userData'), 'settings.json');
    this.data = { ...DEFAULT_SETTINGS };
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = { ...DEFAULT_SETTINGS, ...parsed };
    } catch (_) {
      this.data = { ...DEFAULT_SETTINGS };
    }
  }

  get() {
    return { ...this.data };
  }

  set(patch) {
    if (!patch || typeof patch !== 'object') return this.get();
    for (const key of Object.keys(patch)) {
      if (key in DEFAULT_SETTINGS) this.data[key] = patch[key];
    }
    this.save();
    return this.get();
  }

  reset() {
    // 只重置用户可配置项，保留界面状态
    const keep = ['lastFolder', 'lastFile', 'openFiles', 'expandedDirs', 'sidebarWidth', 'sidebarVisible', 'viewMode', 'splitRatio', 'settingsTab'];
    const next = { ...DEFAULT_SETTINGS };
    for (const k of keep) next[k] = this.data[k];
    this.data = next;
    this.save();
    return this.get();
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[settings] save failed', err);
    }
  }
}

module.exports = { SettingsStore, DEFAULT_SETTINGS };
