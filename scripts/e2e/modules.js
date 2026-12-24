/*
 * 端到端测试模块清单（按执行顺序）。
 * 新增功能时：在 modules/ 下新建一个模块文件，填写 id / title / covers / run，再加到这里。
 */
'use strict';

module.exports = [
  require('./modules/tree'),
  require('./modules/image-paste'),
  require('./modules/image-viewer'),
  require('./modules/table-paste'),
  require('./modules/basics'),
  require('./modules/html-embed'),
  require('./modules/image-resize'),
  require('./modules/code-block'),
  require('./modules/tabs'),
  require('./modules/doc-links'),
  require('./modules/line-breaks'),
  require('./modules/md-toolbar'),
  require('./modules/table-edit'),
  require('./modules/file-move'),
  require('./modules/task-list')
];

/**
 * 公共文件：几乎所有功能都依赖，改动时无法精确判断影响范围。
 * 自动选择时会加跑冒烟模块，并提示需要时运行全量测试。
 */
module.exports.CORE_FILES = [
  'src/renderer/js/app.js',
  'src/renderer/js/ui.js',
  'src/renderer/index.html',
  'src/renderer/styles/app.css',
  'src/main/main.js',
  'src/main/menu.js',
  'src/preload/preload.js',
  'package.json',
  'package-lock.json',
  'scripts/e2e/index.js',
  'scripts/run-electron.js'
];

/** 冒烟模块：覆盖启动、文件树、打开 / 切换 / 关闭文档这条主路径 */
module.exports.SMOKE = ['tree', 'tabs'];
