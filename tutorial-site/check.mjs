import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Fast, dependency-free consistency check (no browser needed):
//   - chapter metadata + source references exist
//   - every internal link in the generated site resolves
//   - TOC anchors exist, ids are unique, no leftover generator artifacts
// Run: node tutorial-site/build.mjs && node tutorial-site/check.mjs
// (npm run check does both.)

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CONTENT = path.join(ROOT, 'content');
const SITE = path.join(ROOT, 'site');
const errors = [];
const notes = [];
const ENGINE_ROOT = path.resolve(ROOT, '..');
const hasEngineTree = await fs.access(path.join(ENGINE_ROOT, 'src')).then(() => true).catch(() => false);
let skippedSourceChecks = 0;

function parseFrontmatter(raw) {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) return {};
  const end = text.indexOf('\n---', 4);
  if (end < 0) return {};
  const out = {};
  let listKey = null;
  for (const line of text.slice(4, end).split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) { out[listKey].push(item[1].replace(/^['"]|['"]$/g, '')); continue; }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    listKey = null;
    if (kv[2].trim() === '') { out[kv[1]] = []; listKey = kv[1]; }
    else out[kv[1]] = kv[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

function parseSourceSpec(raw) {
  const text = String(raw).trim();
  const m = /^(.*?):(\d[\d,\s-]*)$/.exec(text);
  return m ? { path: m[1], ranges: m[2] } : { path: text, ranges: '' };
}

function parseRanges(spec) {
  const out = [];
  for (const part of spec.split(',')) {
    const m = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part);
    if (!m) return null;
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    out.push({ start, end });
  }
  return out.length ? out : null;
}

function lineCountOf(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

const files = (await fs.readdir(CONTENT)).filter((f) => f.endsWith('.md')).sort();
const sourceLineCache = new Map();
const pages = [];
const slugs = new Map();
const orders = new Map();
for (const file of files) {
  const raw = await fs.readFile(path.join(CONTENT, file), 'utf8');
  const fm = parseFrontmatter(raw);
  const slug = fm.slug || file.replace(/\.md$/, '');
  for (const key of ['title', 'slug', 'order', 'part', 'summary']) {
    if (!fm[key]) errors.push(file + ': frontmatter 缺少 ' + key);
  }
  if (slugs.has(slug)) errors.push('重复 slug: ' + slug + ' (' + slugs.get(slug) + ', ' + file + ')');
  slugs.set(slug, file);
  if (orders.has(String(fm.order))) errors.push('重复 order: ' + fm.order + ' (' + orders.get(String(fm.order)) + ', ' + file + ')');
  orders.set(String(fm.order), file);
  const fenceCount = raw.split('\n').filter((line) => line.startsWith('```')).length;
  if (fenceCount % 2) errors.push(file + ': 代码块围栏数量为奇数，可能有未闭合的代码块');
  for (const m of raw.matchAll(/^```[^\n]*title="([^"（]+)（第\s*(\d+)\s*[–-]\s*(\d+)\s*行/gm)) {
    const srcPath = m[1], start = Number(m[2]), end = Number(m[3]);
    if (start < 1 || end < start) errors.push(file + ': 代码块标题行号无效 -> ' + m[0]);
    if (hasEngineTree) {
      try {
        let text = sourceLineCache.get(srcPath);
        if (text === undefined) { text = await fs.readFile(path.join(ENGINE_ROOT, srcPath), 'utf8'); sourceLineCache.set(srcPath, text); }
        const total = lineCountOf(text);
        if (end > total) errors.push(file + ': 代码块标题行号超出文件长度（' + total + ' 行）-> ' + srcPath + ' ' + start + '-' + end);
      } catch { errors.push(file + ': 代码块标题引用的文件不存在 -> ' + srcPath); }
    }
  }
  for (const rawSource of fm.sources || []) {
    const spec = parseSourceSpec(rawSource);
    const ranges = spec.ranges ? parseRanges(spec.ranges) : null;
    if (!ranges) {
      errors.push(file + ': sources 必须带行号区间（如 path:10-38），当前 -> ' + rawSource);
      continue;
    }
    for (const range of ranges) {
      if (range.start < 1 || range.end < range.start) {
        errors.push(file + ': 行号区间无效 -> ' + rawSource);
      }
    }
    if (!hasEngineTree) { skippedSourceChecks += ranges.length; continue; }
    try {
      let text = sourceLineCache.get(spec.path);
      if (text === undefined) {
        text = await fs.readFile(path.join(ENGINE_ROOT, spec.path), 'utf8');
        sourceLineCache.set(spec.path, text);
      }
      const total = lineCountOf(text);
      for (const range of ranges) {
        if (range.end > total) {
          errors.push(file + ': sources 行号超出文件长度（' + total + ' 行）-> ' + rawSource);
        }
      }
    } catch {
      // Inside the engine repository (../src exists) a missing source is an error.
      // In a standalone docs repository (e.g. GitHub Pages CI) the engine tree is absent,
      // so these paths are labels for readers rather than files this repo can verify.
      errors.push(file + ': sources 引用的文件不存在 -> ' + rawSource);
    }
  }
  pages.push({ file, slug, title: fm.title, home: fm.home === 'true', sources: fm.sources || [] });
}
pages.sort((a, b) => Number(a.order) - Number(b.order));

const siteFiles = (await fs.readdir(SITE)).filter((f) => f.endsWith('.html'));
const expected = pages.map((p) => (p.home ? 'index.html' : p.slug + '.html'));
for (const url of expected) {
  if (!siteFiles.includes(url)) errors.push('构建产物缺失: ' + url);
}
for (const f of siteFiles) {
  if (f === '404.html') continue;
  if (!expected.includes(f)) errors.push('多余的未登记页面: ' + f);
}

let checkedLinks = 0;
let hrefCount = 0;
const siteIds = new Map();
for (const f of siteFiles) {
  const html = await fs.readFile(path.join(SITE, f), 'utf8');
  if (html.includes('§') || html.includes('¶')) errors.push(f + ': 含有占位符字符');
  if (html.includes('<!-- raw -->') || html.includes('<!-- /raw -->')) errors.push(f + ': raw 标记未展开');
  if (html.includes('<!-- chapter-cards -->')) errors.push(f + ': chapter-cards 标记未替换');
  if (/href="[^"]*\.md(?:[#?"])/.test(html)) errors.push(f + ': 仍存在 .md 链接');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  siteIds.set(f, new Set(ids));
  const dup = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (dup.length) errors.push(f + ': 重复 id -> ' + dup.join(', '));
  for (const m of html.matchAll(/data-toc="([^"]+)"/g)) {
    if (!ids.includes(m[1])) errors.push(f + ': TOC 指向不存在的 id -> ' + m[1]);
  }
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const rawUrl = m[1];
    if (/^(?:https?:|mailto:|#|data:)/.test(rawUrl)) continue;
    hrefCount++;
    const clean = rawUrl.split('#')[0].split('?')[0];
    if (!clean) continue;
    checkedLinks++;
    try { await fs.access(path.join(SITE, decodeURIComponent(clean))); }
    catch { errors.push(f + ': 断链 -> ' + rawUrl); }
  }
}

let checkedAnchors = 0;
for (const f of siteFiles) {
  const html = await fs.readFile(path.join(SITE, f), 'utf8');
  for (const m of html.matchAll(/href="([^"]+)"/g)) {
    const href = m[1];
    if (!href.includes('#') || /^(?:https?:|mailto:|data:)/.test(href)) continue;
    const [filePart, ...fragmentParts] = href.split('#');
    const fragment = fragmentParts.join('#');
    if (!fragment) continue;
    const target = filePart || f;
    if (!siteFiles.includes(target)) continue;
    checkedAnchors++;
    let decoded = fragment;
    try { decoded = decodeURIComponent(fragment); } catch { /* keep raw fragment */ }
    if (!siteIds.get(target)?.has(decoded)) errors.push(f + ': 锚点不存在 -> ' + href);
  }
}

console.log('章节: ' + pages.length + ' | 页面: ' + siteFiles.length + ' | 站内链接: ' + checkedLinks + ' | 锚点: ' + checkedAnchors + ' | 源码坐标: ' + pages.reduce((n, p) => n + p.sources.length, 0));
if (!hasEngineTree) console.log('未检测到引擎源码树（standalone docs 仓库）：跳过 ' + skippedSourceChecks + ' 条源码坐标的文件存在性检查；' + '链接、锚点与 Frontmatter 仍然检查。');
if (errors.length) {
  console.error('\n发现 ' + errors.length + ' 个问题:');
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
console.log('检查通过：frontmatter、源码坐标、页面产物、链接、锚点与占位符均正常。');
