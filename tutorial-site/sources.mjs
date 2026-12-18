import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Which tutorial pages should I update when this engine file changes?
//   node tutorial-site/sources.mjs src/render/renderer_rendering.cpp shaders/sw_modules/ssao/ssao.slang
// Lists pages that declare the file in frontmatter "sources" and, separately,
// pages that merely mention it in prose/code. Exact paths; no dependencies.

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CONTENT = path.join(ROOT, 'content');
const args = process.argv.slice(2).map((a) => a.replace(/\\/g, '/').replace(/^\.\//, ''));

if (!args.length) {
  console.log('用法: node tutorial-site/sources.mjs <仓库相对路径> [更多路径...]');
  console.log('示例: node tutorial-site/sources.mjs src/render/renderer_rendering.cpp');
  process.exit(0);
}

async function collect(dir, prefix = '') {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_')) continue;
    const rel = prefix ? prefix + '/' + entry.name : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await collect(full, rel)));
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push({ file: rel, full });
  }
  return out;
}

function parse(raw) {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  let fm = '';
  let body = text;
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---', 4);
    if (end >= 0) { fm = text.slice(4, end); body = text.slice(end + 4).replace(/^\n/, ''); }
  }
  const title = /^title:\s*(.+)$/m.exec(fm)?.[1]?.trim() || '';
  const chapter = /^chapter:\s*(.+)$/m.exec(fm)?.[1]?.trim() || '';
  const orderText = /^order:\s*(.+)$/m.exec(fm)?.[1]?.trim() || '';
  const order = Number(orderText || 999);
  const block = /^sources:\n((?:\s+-\s+.+\n?)+)/m.exec(fm);
  const rawSources = block ? block[1].split('\n').filter(Boolean).map((l) => l.replace(/^\s+-\s+/, '').trim()) : [];
  const sources = rawSources.map((rawSpec) => {
    const m = /^(.*?):(\d[\d,\s-]*)$/.exec(rawSpec);
    return m ? { path: m[1], lines: m[2] } : { path: rawSpec, lines: '' };
  });
  return { title, chapter, order, sources, body };
}

const files = await collect(CONTENT);
const pages = [];
for (const item of files) {
  const raw = await fs.readFile(item.full, 'utf8');
  pages.push({ ...item, ...parse(raw), text: raw });
}
const chapterPages = pages.filter((p) => !p.chapter);
const chapterBySlug = new Map(chapterPages.map((p) => {
  const slug = (/^slug:\s*(.+)$/m.exec(p.text)?.[1] || '').trim();
  return [slug, p];
}));
for (const p of pages) {
  p.chapterTitle = p.chapter ? (chapterBySlug.get(p.chapter)?.title || p.chapter) : '';
  p.chapterOrder = p.chapter ? (chapterBySlug.get(p.chapter)?.order ?? 999) : p.order;
  p.sort = p.chapter ? p.chapterOrder * 1000 + p.order : p.order * 1000;
}
pages.sort((a, b) => a.sort - b.sort || a.file.localeCompare(b.file));

for (const changed of args) {
  const direct = pages.filter((p) => p.sources.some((s) => s.path === changed));
  const prose = pages.filter((p) => !direct.includes(p) && p.body.includes(changed));
  console.log('\n' + changed);
  if (!direct.length && !prose.length) { console.log('  （没有任何教程页面引用这个路径）'); continue; }
  for (const p of direct) {
    const lines = p.sources.filter((s) => s.path === changed).map((s) => s.lines).filter(Boolean).join(' / ');
    const label = p.chapter ? p.chapterTitle + ' / ' + p.title : p.title;
    console.log('  [源码坐标] ' + label + (lines ? '  [' + lines + ']' : '') + '  -> content/' + p.file);
  }
  for (const p of prose) {
    const label = p.chapter ? p.chapterTitle + ' / ' + p.title : p.title;
    console.log('  [正文提及] ' + label + '  -> content/' + p.file);
  }
}
