import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Which tutorial chapters should I update when this engine file changes?
//   node tutorial-site/sources.mjs src/render/renderer_rendering.cpp shaders/sw_modules/ssao/ssao.slang
// Lists chapters that declare the file in frontmatter "sources" and, separately,
// chapters that merely mention it in prose/code. Exact paths; no dependencies.

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CONTENT = path.join(ROOT, 'content');
const args = process.argv.slice(2).map((a) => a.replace(/\\/g, '/').replace(/^\.\//, ''));

if (!args.length) {
  console.log('用法: node tutorial-site/sources.mjs <仓库相对路径> [更多路径...]');
  console.log('示例: node tutorial-site/sources.mjs src/render/renderer_rendering.cpp');
  process.exit(0);
}

const files = (await fs.readdir(CONTENT)).filter((f) => f.endsWith('.md')).sort();
const chapters = [];
for (const file of files) {
  const text = await fs.readFile(path.join(CONTENT, file), 'utf8');
  const titleMatch = text.match(/^title:\s*(.+)$/m);
  const orderMatch = text.match(/^order:\s*(.+)$/m);
  const block = text.match(/^sources:\n((?:\s+-\s+.+\n?)+)/m);
  const rawSources = block ? block[1].split('\n').filter(Boolean).map((l) => l.replace(/^\s+-\s+/, '').trim()) : [];
  const sources = rawSources.map((raw) => {
    const m = /^(.*?):(\d[\d,\s-]*)$/.exec(raw);
    return m ? { path: m[1], lines: m[2] } : { path: raw, lines: '' };
  });
  chapters.push({
    file, title: titleMatch ? titleMatch[1].trim() : file, order: orderMatch ? Number(orderMatch[1]) : 999,
    sources, text,
  });
}
chapters.sort((a, b) => a.order - b.order);

for (const changed of args) {
  const direct = chapters.filter((c) => c.sources.some((s) => s.path === changed));
  const prose = chapters.filter((c) => !c.sources.includes(changed) && c.text.includes(changed));
  console.log('\n' + changed);
  if (!direct.length && !prose.length) { console.log('  （没有任何章节引用这个路径）'); continue; }
  for (const c of direct) {
    const lines = c.sources.filter((s) => s.path === changed).map((s) => s.lines).filter(Boolean).join(' / ');
    console.log('  [源码坐标] ' + c.title + (lines ? '  [' + lines + ']' : '') + '  -> content/' + c.file);
  }
  for (const c of prose) console.log('  [正文提及] ' + c.title + '  -> content/' + c.file);
}
