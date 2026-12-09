'use strict';

/**
 * 文件树拖放移动：移动 Markdown / 目录，并同步它引用的附件。
 *
 * 策略：
 * - 目录整体移动，内部相对结构不变，不做引用改写。
 * - Markdown 移动时解析其中的相对路径引用（图片 / iframe / 链接 / 引用式写法）；
 *   独占附件搬到新目录的相同相对位置，被其它文档共用或位于原目录之外的附件留在原处、改写引用指回。
 * - 目标同名时自动生成 -1 / -2 文件名，并同步改写文档内的引用。
 */

const fsp = require('fs').promises;
const path = require('path');
const { isMarkdown, toMarkdownRelative } = require('./fsService');

const IGNORED_NAMES = new Set(['.DS_Store', 'node_modules', '.git', '.svn', '.hg', 'Thumbs.db', 'desktop.ini']);

function isSamePath(a, b) {
  if (!a || !b) return false;
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** child 是否位于 parent 之内（不含 parent 自身） */
function isInside(child, parent) {
  if (!child || !parent) return false;
  const rel = path.relative(parent, child);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch (_) {
    return false;
  }
}

async function uniquePath(dir, base, ext) {
  let candidate = path.join(dir, base + ext);
  let i = 1;
  while (await exists(candidate)) {
    candidate = path.join(dir, `${base}-${i}${ext}`);
    i += 1;
  }
  return candidate;
}

/** 把代码块内容替换为等长空白，避免把示例代码里的路径当成真实引用；索引保持不变 */
function maskCodeBlocks(text) {
  return text.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g, (m) => m.replace(/[^\n]/g, ' '));
}

/**
 * 解析 Markdown 中的相对路径引用，返回带原字符串起止位置的列表。
 * 覆盖 ![alt](path)、[text](path)、<img>/<iframe>/<a> 属性、引用式定义 [id]: path。
 */
function parseReferences(content, mdPath) {
  const masked = maskCodeBlocks(content);
  const refs = [];
  const seen = new Set();
  const baseDir = path.dirname(mdPath);

  const add = (raw, kind, start) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    if (/^(https?:|mailto:|data:|file:|javascript:)/i.test(trimmed)) return;
    if (path.isAbsolute(trimmed)) return;
    const cut = trimmed.search(/[#?]/);
    const clean = cut >= 0 ? trimmed.slice(0, cut) : trimmed;
    if (!clean) return;
    let decoded;
    try {
      decoded = decodeURIComponent(clean);
    } catch (_) {
      decoded = clean;
    }
    const key = `${start}:${raw}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ raw, decoded, abs: path.resolve(baseDir, decoded), start, end: start + raw.length, kind });
  };

  const inline = /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
  let m;
  while ((m = inline.exec(masked))) add(m[1], 'inline', m.index + m[0].indexOf(m[1]));

  const html = /<(?:img|iframe|video|audio|source|embed|a|link)\b[^>]*?\b(src|href)\s*=\s*(["'])(.*?)\2[^>]*>/gi;
  while ((m = html.exec(masked))) add(m[3], 'html', m.index + m[0].indexOf(m[3], m[0].indexOf(m[1])));

  const refDef = /^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/gm;
  while ((m = refDef.exec(masked))) add(m[1], 'ref', m.index + m[0].indexOf(m[1]));

  return refs.sort((a, b) => a.start - b.start);
}

/** 用记录的原位置替换路径字符串，从后往前应用，避免索引偏移 */
function rewriteContent(content, replacements) {
  let out = content;
  for (const r of replacements.slice().sort((a, b) => b.start - a.start)) {
    if (r.newRaw === r.raw || r.start < 0 || r.end > out.length) continue;
    out = out.slice(0, r.start) + r.newRaw + out.slice(r.end);
  }
  return out;
}

/** 递归收集根目录下所有 Markdown（用于检测附件是否被共用） */
async function collectMarkdown(dir, out, depth = 0) {
  if (depth > 24 || out.length > 20000) return;
  let dirents;
  try {
    dirents = await fsp.readdir(dir, { withFileTypes: true });
  } catch (_) {
    return;
  }
  for (const ent of dirents) {
    if (IGNORED_NAMES.has(ent.name) || ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) await collectMarkdown(full, out, depth + 1);
    else if (isMarkdown(ent.name)) out.push(full);
  }
}

const noop = (src) => ({ newPath: src, renamed: false, isDir: false, moved: 0, skipped: [], assets: [], rewritten: 0 });

/**
 * 把 src 移动到 targetDir。
 * @param {string} src 源文件或目录绝对路径
 * @param {string} targetDir 目标目录绝对路径
 * @param {{root?: string}} opts root 用于检测附件是否被其它文档共用
 */
async function moveItem(src, targetDir, { root = null } = {}) {
  src = path.resolve(src);
  targetDir = path.resolve(targetDir);
  if (isSamePath(src, targetDir)) throw new Error('源和目标相同');

  const st = await fsp.stat(src).catch(() => null);
  if (!st) throw new Error('源文件或文件夹不存在');
  const tst = await fsp.stat(targetDir).catch(() => null);
  if (!tst || !tst.isDirectory()) throw new Error('目标文件夹不存在');

  const isDir = st.isDirectory();
  if (isDir && (isSamePath(targetDir, src) || isInside(targetDir, src))) {
    throw new Error('不能把文件夹移动到它自己或它的子文件夹里');
  }
  if (!isDir && isSamePath(path.dirname(src), targetDir)) return noop(src);

  let dest = path.join(targetDir, path.basename(src));
  if (isSamePath(dest, src)) return noop(src);
  let renamed = false;
  if (await exists(dest)) {
    const ext = isDir ? '' : path.extname(src);
    const base = isDir ? path.basename(src) : path.basename(src, ext);
    dest = await uniquePath(targetDir, base, ext);
    renamed = true;
  }

  // 目录整体移动：内部相对结构不变，无需改写引用
  if (isDir) {
    await fsp.rename(src, dest);
    return { newPath: dest, renamed, isDir: true, moved: 0, skipped: [], assets: [], rewritten: 0 };
  }

  const isMd = isMarkdown(src);
  const content = isMd ? await fsp.readFile(src, 'utf8') : '';
  const refs = isMd ? parseReferences(content, src) : [];

  const oldDir = path.dirname(src);
  const newDir = path.dirname(dest);

  const assetRefs = [];
  const otherRefs = [];
  for (const ref of refs) {
    const ast = await fsp.stat(ref.abs).catch(() => null);
    if (!ast || ast.isDirectory()) continue;
    if (!isMd || isMarkdown(ref.abs)) otherRefs.push(ref);
    else assetRefs.push(ref);
  }

  // 找出被其它文档共用的附件：共用时保留原位，只改写引用
  const shared = new Set();
  if (assetRefs.length && root) {
    const others = [];
    await collectMarkdown(root, others);
    for (const md of others) {
      if (isSamePath(md, src)) continue;
      const text = await fsp.readFile(md, 'utf8').catch(() => '');
      for (const ref of parseReferences(text, md)) {
        for (const ar of assetRefs) if (isSamePath(ref.abs, ar.abs)) shared.add(ar.abs);
      }
    }
  }

  const replacements = [];
  const moves = [];
  const skipped = [];

  for (const ref of assetRefs) {
    const abs = ref.abs;
    const relOld = path.relative(oldDir, abs);
    const inOldDir = !!relOld && !relOld.startsWith('..') && !path.isAbsolute(relOld);
    if (!inOldDir || shared.has(abs)) {
      skipped.push({ path: abs, reason: shared.has(abs) ? 'shared' : 'outside' });
      const newRel = toMarkdownRelative(dest, abs);
      if (newRel !== ref.decoded) replacements.push({ ...ref, newRaw: newRel });
      continue;
    }
    let to = path.join(newDir, relOld);
    if (isSamePath(to, abs)) continue;
    if (await exists(to)) {
      const ext = path.extname(to);
      to = await uniquePath(path.dirname(to), path.basename(to, ext), ext);
    }
    moves.push({ from: abs, to });
    const newRel = toMarkdownRelative(dest, to);
    if (newRel !== ref.decoded) replacements.push({ ...ref, newRaw: newRel });
  }

  // 指向其它文档 / 根外文件的链接不搬，只重算相对路径
  for (const ref of otherRefs) {
    const newRel = toMarkdownRelative(dest, ref.abs);
    if (newRel !== ref.decoded) replacements.push({ ...ref, newRaw: newRel });
  }

  // 先搬附件，再移文档，最后写回改写后的内容
  await fsp.mkdir(newDir, { recursive: true });
  for (const mv of moves) {
    await fsp.mkdir(path.dirname(mv.to), { recursive: true });
    await fsp.rename(mv.from, mv.to);
  }
  await fsp.rename(src, dest);
  if (isMd && replacements.length) {
    const next = rewriteContent(content, replacements);
    if (next !== content) await fsp.writeFile(dest, next, 'utf8');
  }

  return {
    newPath: dest,
    renamed,
    isDir: false,
    moved: moves.length,
    skipped,
    assets: moves.map((m) => ({ from: m.from, to: m.to })),
    rewritten: replacements.length
  };
}

module.exports = { moveItem, parseReferences, rewriteContent, isSamePath, isInside };
