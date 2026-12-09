'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const MD_EXT = new Set(['.md', '.markdown', '.mdown', '.mkd']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif']);
const IGNORED_NAMES = new Set([
  '.DS_Store',
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  // Windows 系统文件
  'Thumbs.db',
  'desktop.ini',
  '$RECYCLE.BIN',
  'System Volume Information'
]);

const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'image/tiff': '.tiff',
  'image/avif': '.avif'
};

function isMarkdown(p) {
  return MD_EXT.has(path.extname(p).toLowerCase());
}

function isImage(p) {
  return IMAGE_EXT.has(path.extname(p).toLowerCase());
}

const HTML_EXT = new Set(['.html', '.htm']);

function isHtml(p) {
  return HTML_EXT.has(path.extname(p).toLowerCase());
}

/** 文件树排序方式：ctimeDesc（默认）| ctimeAsc | nameAsc | nameDesc */
const TREE_SORTS = new Set(['ctimeDesc', 'ctimeAsc', 'nameAsc', 'nameDesc']);
const NAME_COLLATOR = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });

/** 创建时间：优先 birthtime；部分文件系统不可用时退回 ctime / mtime */
function createdTime(stat) {
  if (!stat) return 0;
  return stat.birthtimeMs || stat.ctimeMs || stat.mtimeMs || 0;
}

/** 文件树排序比较器：文件夹始终在前，名称用中文自然排序 */
function compareItems(a, b, mode) {
  if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
  const byName = NAME_COLLATOR.compare(a.name, b.name);
  if (mode === 'nameAsc') return byName;
  if (mode === 'nameDesc') return -byName;
  const byTime = mode === 'ctimeAsc' ? a.created - b.created : b.created - a.created;
  return byTime || byName;
}

function sortItems(items, sort) {
  const mode = TREE_SORTS.has(sort) ? sort : 'ctimeDesc';
  return items.sort((a, b) => compareItems(a, b, mode));
}

/** 读取单层目录（文件树按需懒加载） */
async function readDir(dir, { showHidden = false, showAll = false, sort = 'ctimeDesc' } = {}) {
  const dirents = await fsp.readdir(dir, { withFileTypes: true });
  const items = [];
  for (const d of dirents) {
    const name = d.name;
    if (IGNORED_NAMES.has(name)) continue;
    if (!showHidden && name.startsWith('.')) continue;
    const full = path.join(dir, name);
    let stat = null;
    try {
      stat = await fsp.stat(full);
    } catch (_) {
      // 权限等特殊文件仍展示，只是没有有效的排序时间
    }
    if (d.isSymbolicLink() && (!stat || !stat.isDirectory())) {
      // 断开的软链接，或非目录软链接按普通文件处理；stat 失败时跳过
      if (!stat) continue;
    }
    const isDir = stat ? stat.isDirectory() : d.isDirectory();
    if (!isDir && !showAll && !isMarkdown(name)) continue;
    items.push({
      name,
      path: full,
      isDir,
      created: createdTime(stat),
      kind: isDir ? 'dir' : isMarkdown(name) ? 'markdown' : isImage(name) ? 'image' : 'file'
    });
  }
  return sortItems(items, sort);
}

/**
 * 递归搜索文件名 / 相对路径（用于文件树顶部搜索框）。
 * 忽略 node_modules、.git 等目录；默认只搜 Markdown，showAll 时可搜所有文件。
 */
async function searchFiles(dir, query, { showHidden = false, showAll = false, sort = 'ctimeDesc', limit = 500 } = {}) {
  const q = String(query == null ? '' : query).trim().toLocaleLowerCase('zh-Hans-CN');
  if (!q || !dir) return { items: [], truncated: false };
  const max = Math.max(1, Math.min(2000, Number(limit) || 500));
  const found = [];
  let truncated = false;

  async function walk(current, depth) {
    if (found.length >= max || depth > 24) {
      if (found.length >= max) truncated = true;
      return;
    }
    let dirents;
    try {
      dirents = await fsp.readdir(current, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const ent of dirents) {
      if (found.length >= max) {
        truncated = true;
        break;
      }
      const name = ent.name;
      if (IGNORED_NAMES.has(name)) continue;
      if (!showHidden && name.startsWith('.')) continue;
      const full = path.join(current, name);
      const isDir = ent.isDirectory();
      if (isDir) {
        await walk(full, depth + 1);
        continue;
      }
      if (!showAll && !isMarkdown(name)) continue;
      const rel = path.relative(dir, full);
      if (!name.toLocaleLowerCase('zh-Hans-CN').includes(q) && !rel.toLocaleLowerCase('zh-Hans-CN').includes(q)) continue;
      const stat = await fsp.stat(full).catch(() => null);
      found.push({
        name,
        path: full,
        rel,
        isDir: false,
        created: createdTime(stat),
        kind: isMarkdown(name) ? 'markdown' : isImage(name) ? 'image' : isHtml(name) ? 'file' : 'file'
      });
    }
  }

  await walk(dir, 0);
  return { items: sortItems(found, sort), truncated };
}

const WIN_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** 校验文件/文件夹名；Windows 规则更严格 */
function validateName(name, platform = process.platform) {
  const n = String(name || '').trim();
  if (!n) throw new Error('名称不能为空');
  if (n === '.' || n === '..') throw new Error('名称不合法');
  if (platform === 'win32') {
    if (/[<>:"/\\|?*\u0000-\u001f]/.test(n)) throw new Error('名称不能包含 \\ / : * ? " < > | 等字符');
    if (WIN_RESERVED.test(n)) throw new Error(`“${n}” 是 Windows 保留名称`);
    if (/[. ]$/.test(n)) throw new Error('名称不能以点或空格结尾');
  } else if (/[/\\:\0]/.test(n)) {
    throw new Error('名称不能包含 / \\ : 等字符');
  }
  return n;
}

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch (_) {
    return false;
  }
}

async function createFile(dir, name) {
  let n = validateName(name);
  if (!path.extname(n)) n += '.md';
  const full = path.join(dir, n);
  if (await exists(full)) throw new Error(`“${n}” 已存在`);
  await fsp.mkdir(dir, { recursive: true });
  const title = path.basename(n, path.extname(n));
  const initial = isMarkdown(n) ? `# ${title}\n\n` : '';
  await fsp.writeFile(full, initial, { encoding: 'utf8', flag: 'wx' });
  return full;
}

async function createFolder(dir, name) {
  const n = validateName(name);
  const full = path.join(dir, n);
  if (await exists(full)) throw new Error(`“${n}” 已存在`);
  await fsp.mkdir(full);
  return full;
}

async function rename(oldPath, newName) {
  const n = validateName(newName);
  const target = path.join(path.dirname(oldPath), n);
  if (target === oldPath) return oldPath;
  // macOS 默认大小写不敏感：允许仅大小写变化的重命名
  if (target.toLowerCase() !== oldPath.toLowerCase() && (await exists(target))) {
    throw new Error(`“${n}” 已存在`);
  }
  await fsp.rename(oldPath, target);
  return target;
}

function pad(n, w = 2) {
  return String(n).padStart(w, '0');
}

function timestampName() {
  const d = new Date();
  const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 6);
  return `image-${ts}-${rand}`;
}

/** 生成不冲突的文件路径 */
async function uniquePath(dir, base, ext) {
  let candidate = path.join(dir, base + ext);
  let i = 1;
  while (await exists(candidate)) {
    candidate = path.join(dir, `${base}-${i}${ext}`);
    i += 1;
  }
  return candidate;
}

function sanitizeFolderName(folder) {
  const f = String(folder || 'assets').trim().replace(/^[/\\]+|[/\\]+$/g, '');
  if (!f || f.split(/[/\\]/).some((seg) => seg === '..')) return 'assets';
  return f;
}

/** 计算 Markdown 中可用的相对路径（POSIX 分隔符，对空格等字符做 URL 编码） */
function toMarkdownRelative(mdPath, filePath) {
  const rel = path.relative(path.dirname(mdPath), filePath).split(path.sep).join('/');
  return rel
    .split('/')
    .map((seg) => encodeURIComponent(seg).replace(/%40/g, '@'))
    .join('/');
}

/** 保存粘贴的图片二进制数据到 <md 所在目录>/<imageFolder>/ */
async function saveImageData(mdPath, data, mime, imageFolder) {
  if (!mdPath) throw new Error('请先打开一个 Markdown 文件');
  const ext = MIME_EXT[String(mime || '').toLowerCase()] || '.png';
  const dir = path.join(path.dirname(mdPath), sanitizeFolderName(imageFolder));
  await fsp.mkdir(dir, { recursive: true });
  const target = await uniquePath(dir, timestampName(), ext);
  await fsp.writeFile(target, Buffer.from(data));
  return { absPath: target, relPath: toMarkdownRelative(mdPath, target), name: path.basename(target) };
}

/** 复制已有图片文件（拖拽 / 从 Finder 复制）到 assets 目录 */
async function copyImageFile(mdPath, srcPath, imageFolder) {
  if (!mdPath) throw new Error('请先打开一个 Markdown 文件');
  if (!isImage(srcPath) && path.extname(srcPath).toLowerCase() !== '.tiff') {
    throw new Error('不支持的图片格式');
  }
  const dir = path.join(path.dirname(mdPath), sanitizeFolderName(imageFolder));
  // 图片已在目标 assets 目录内则直接引用
  if (path.dirname(srcPath) === dir) {
    return { absPath: srcPath, relPath: toMarkdownRelative(mdPath, srcPath), name: path.basename(srcPath) };
  }
  await fsp.mkdir(dir, { recursive: true });
  const ext = path.extname(srcPath);
  const base = path.basename(srcPath, ext).replace(/\s+/g, '-') || timestampName();
  const target = await uniquePath(dir, base, ext.toLowerCase());
  await fsp.copyFile(srcPath, target);
  return { absPath: target, relPath: toMarkdownRelative(mdPath, target), name: path.basename(target) };
}

/** 文件名去掉路径分隔符、控制字符与 Windows 非法字符，空白转为 - */
function safeBaseName(name) {
  return String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 120);
}

/**
 * 复制 HTML 单文件到附件目录（与图片共用目录设置）。
 * 已在目标目录内的文件直接引用，不重复复制。
 */
async function copyHtmlFile(mdPath, srcPath, folder) {
  if (!mdPath) throw new Error('请先打开一个 Markdown 文件');
  if (!isHtml(srcPath)) throw new Error('只支持 .html / .htm 文件');
  const dir = path.join(path.dirname(mdPath), sanitizeFolderName(folder));
  if (path.dirname(srcPath) === dir) {
    return { absPath: srcPath, relPath: toMarkdownRelative(mdPath, srcPath), name: path.basename(srcPath) };
  }
  await fsp.mkdir(dir, { recursive: true });
  const ext = path.extname(srcPath).toLowerCase();
  const base = safeBaseName(path.basename(srcPath, path.extname(srcPath))) || timestampName().replace('image', 'page');
  const target = await uniquePath(dir, base, ext);
  await fsp.copyFile(srcPath, target);
  return { absPath: target, relPath: toMarkdownRelative(mdPath, target), name: path.basename(target) };
}

/** 保存无磁盘路径的 HTML 内容（如从浏览器下载栏拖入）到附件目录 */
async function saveHtmlData(mdPath, data, name, folder) {
  if (!mdPath) throw new Error('请先打开一个 Markdown 文件');
  const dir = path.join(path.dirname(mdPath), sanitizeFolderName(folder));
  await fsp.mkdir(dir, { recursive: true });
  const raw = String(name || '');
  const ext = isHtml(raw) ? path.extname(raw).toLowerCase() : '.html';
  const base = safeBaseName(raw.slice(0, raw.length - path.extname(raw).length)) || timestampName().replace('image', 'page');
  const target = await uniquePath(dir, base, ext);
  await fsp.writeFile(target, Buffer.from(data));
  return { absPath: target, relPath: toMarkdownRelative(mdPath, target), name: path.basename(target) };
}

module.exports = {
  readDir,
  searchFiles,
  createFile,
  createFolder,
  rename,
  validateName,
  exists,
  isMarkdown,
  isImage,
  saveImageData,
  copyImageFile,
  isHtml,
  copyHtmlFile,
  saveHtmlData,
  toMarkdownRelative
};
