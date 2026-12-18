import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMarkdown, stripMarkdown, slugify } from './lib/markdown.mjs';
import { escapeHtml } from './lib/highlight.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CONTENT_DIR = path.join(ROOT, 'content');
const ASSETS_DIR = path.join(ROOT, 'assets');
const OUT_DIR = path.join(ROOT, 'site');

const SITE = {
  title: 'SimpleEngine 工程教程',
  tagline: 'Vulkan 2026 教程的工程化补篇',
  version: '源码同步版 · 2026.12',
};

function parseScalar(value) {
  let v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1);
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}

function parseFrontmatter(source) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) {
    return { data: {}, body: text };
  }
  const end = text.indexOf('\n---', 4);
  if (end < 0) return { data: {}, body: text };
  const block = text.slice(4, end);
  const body = text.slice(end + 4).replace(/^\n/, '');
  const data = {};
  let currentList = null;
  for (const rawLine of block.split('\n')) {
    if (rawLine.trim() === '' || rawLine.trim().startsWith('#')) continue;
    const listItem = rawLine.match(/^\s+-\s+(.*)$/);
    if (listItem && currentList) {
      currentList.push(parseScalar(listItem[1]));
      continue;
    }
    const kv = rawLine.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    currentList = null;
    const [, key, rawValue] = kv;
    if (rawValue.trim() === '') {
      data[key] = [];
      currentList = data[key];
    } else if (/^\[.*\]$/.test(rawValue.trim())) {
      data[key] = rawValue.trim().slice(1, -1).split(',').map((s) => parseScalar(s)).filter(Boolean);
    } else {
      data[key] = parseScalar(rawValue);
    }
  }
  return { data, body };
}

function readingMinutes(markdown) {
  const text = stripMarkdown(markdown);
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
  const latin = (text.match(/[A-Za-z0-9_]+/g) || []).length;
  const codeLines = (markdown.match(/^```/gm) || []).length / 2 * 8;
  const minutes = cjk / 330 + latin / 220 + codeLines / 60;
  return Math.max(1, Math.round(minutes));
}

async function collectMarkdownFiles(dir, prefix = '') {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_')) continue;
    const rel = prefix ? prefix + '/' + entry.name : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await collectMarkdownFiles(full, rel)));
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push({ file: rel, full });
  }
  return out;
}

async function loadPages() {
  const files = await collectMarkdownFiles(CONTENT_DIR);
  const all = [];
  for (const file of files) {
    const raw = await fs.readFile(file.full, 'utf8');
    const { data, body } = parseFrontmatter(raw);
    const slug = String(data.slug || path.basename(file.file).replace(/\.md$/, ''));
    all.push({
      file: file.file,
      slug,
      title: data.title || slug,
      order: Number(data.order ?? 999),
      part: data.part || '',
      summary: data.summary || '',
      level: data.level || '',
      tags: Array.isArray(data.tags) ? data.tags : [],
      sources: Array.isArray(data.sources) ? data.sources : [],
      home: data.home === true,
      chapterSlug: data.chapter ? String(data.chapter) : null,
      body,
      minutes: readingMinutes(body),
    });
  }
  const chapters = all.filter((p) => !p.chapterSlug);
  const sections = all.filter((p) => p.chapterSlug);
  chapters.sort((a, b) => a.order - b.order);
  const homeChapter = chapters.find((p) => p.home) || chapters[0];
  if (homeChapter) {
    chapters.splice(chapters.indexOf(homeChapter), 1);
    chapters.unshift(homeChapter);
  }
  for (const chapter of chapters) {
    chapter.kind = 'chapter';
    chapter.part = chapter.part || '正文';
    chapter.url = chapter === homeChapter ? 'index.html' : chapter.slug + '.html';
    chapter.isFirst = chapter === homeChapter;
    chapter.sections = [];
  }
  for (const section of sections) {
    section.kind = 'section';
    const chapter = chapters.find((c) => c.slug === section.chapterSlug);
    if (!chapter) throw new Error('小节 ' + section.file + ' 的 chapter 找不到：' + section.chapterSlug);
    chapter.sections.push(section);
  }
  for (const chapter of chapters) {
    chapter.sections.sort((a, b) => a.order - b.order);
    for (const section of chapter.sections) {
      section.chapter = chapter;
      section.part = chapter.part;
      section.chapterOrder = chapter.order;
      section.chapterTitle = chapter.title;
      section.url = chapter.slug + '-' + section.slug + '.html';
      section.label = String(chapter.order).padStart(2, '0') + '.' + section.order;
      section.minutes = readingMinutes(section.body);
    }
  }
  const pages = [];
  const seenUrls = new Map();
  for (const chapter of chapters) {
    pages.push(chapter);
    for (const section of chapter.sections) pages.push(section);
  }
  for (const p of pages) {
    if (!p.url) throw new Error('页面没有 URL：' + p.file);
    if (seenUrls.has(p.url)) throw new Error('页面 URL 冲突：' + p.url + ' (' + seenUrls.get(p.url) + ', ' + p.file + ')');
    seenUrls.set(p.url, p.file);
  }
  return pages;
}

function icon(name) {
  const icons = {
    menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>',
    sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"/></svg>',
    moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.2A8.6 8.6 0 0 1 9.8 3.5 8.6 8.6 0 1 0 20.5 14.2Z"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    arrowLeft: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg>',
  };
  return icons[name] || '';
}

function brandMark() {
  return `<svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true">
    <defs>
      <linearGradient id="se-mark-a" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#ff7a59"/><stop offset="0.55" stop-color="#ff4b3e"/><stop offset="1" stop-color="#ff2f6d"/>
      </linearGradient>
      <linearGradient id="se-mark-b" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#7ee8ff"/><stop offset="1" stop-color="#4b8cff"/>
      </linearGradient>
    </defs>
    <path d="M20 2.8 34.4 11v18L20 37.2 5.6 29V11z" fill="none" stroke="url(#se-mark-a)" stroke-width="1.7" opacity="0.9"/>
    <path d="M20 11 28 15.5v9L20 29l-8-4.5v-9z" fill="url(#se-mark-a)" opacity="0.92"/>
    <path d="M20 11v18" stroke="#0b0d12" stroke-width="1.8" opacity="0.35"/>
    <circle cx="31.5" cy="29.5" r="3.1" fill="url(#se-mark-b)"/>
  </svg>`;
}

function sidebarHtml(chapters, current) {
  const parts = [];
  for (const chapter of chapters) {
    let part = parts.find((p) => p.name === chapter.part);
    if (!part) { part = { name: chapter.part, chapters: [] }; parts.push(part); }
    part.chapters.push(chapter);
  }
  return parts.map((part) => {
    const items = part.chapters.map((chapter) => {
      const onChapter = current === chapter;
      const onBranch = onChapter || (current.chapter === chapter);
      const active = onChapter ? ' class="active" aria-current="page"' : '';
      const num = String(chapter.order).padStart(2, '0');
      const sections = chapter.sections || [];
      let subnav = '';
      if (sections.length) {
        const subitems = sections.map((section) => {
          const subActive = current === section ? ' class="active" aria-current="page"' : '';
          return '<li><a href="' + section.url + '"' + subActive + '><span class="nav-sub-num">' + section.label + '</span><span>' + escapeHtml(section.title) + '</span></a></li>';
        }).join('');
        subnav = '<details class="nav-sub"' + (onBranch ? ' open' : '') + '><summary><span class="nav-sub-toggle">小节</span><span class="nav-sub-count">' + sections.length + '</span></summary><ul class="nav-sub-list">' + subitems + '</ul></details>';
      }
      return '<li class="nav-item"><a href="' + chapter.url + '"' + active + '><span class="nav-num">' + num + '</span><span class="nav-label">' + escapeHtml(chapter.title) + '</span></a>' + subnav + '</li>';
    }).join('');
    return `<div class="nav-group"><div class="nav-group-title">${escapeHtml(part.name)}</div><ul class="nav-list">${items}</ul></div>`;
  }).join('');
}
function chapterSectionsHtml(chapter) {
  if (!chapter || !chapter.sections || !chapter.sections.length) return '';
  const items = chapter.sections.map((section) => {
    return '<li><a class="section-row" href="' + section.url + '">' +
      '<span class="section-row-num">' + section.label + '</span>' +
      '<span class="section-row-body"><strong>' + escapeHtml(section.title) + '</strong><span>' + escapeHtml(section.summary) + '</span></span>' +
      '<span class="section-row-arrow" aria-hidden="true">' + icon('arrow') + '</span></a></li>';
  }).join('');
  return '<section class="chapter-sections" aria-label="' + (chapter.isFirst ? '项目导览小节' : '本章小节') + '">' +
    '<div class="chapter-sections-head"><span class="chapter-sections-kicker">' + (chapter.isFirst ? 'START HERE' : 'SECTION INDEX') + '</span><span class="chapter-sections-title">' + (chapter.isFirst ? '先读项目导览' : '本章小节') + '</span><span class="chapter-sections-count">' + chapter.sections.length + ' 节</span></div>' +
    '<ol class="chapter-sections-list">' + items + '</ol></section>';
}

function crumbsHtml(page) {
  if (page.isFirst) return '';
  if (page.chapter) {
    return '<nav class="article-crumbs" aria-label="面包屑"><a href="index.html">导览</a><span class="crumb-sep">/</span><a href="' + page.chapter.url + '">' + escapeHtml(page.chapter.title) + '</a><span class="crumb-sep">/</span><span aria-current="page">' + escapeHtml(page.title) + '</span></nav>';
  }
  return '<nav class="article-crumbs" aria-label="面包屑"><a href="index.html">导览</a><span class="crumb-sep">/</span><span>第 ' + page.order + ' 章</span></nav>';
}

function tocHtml(headings) {
  if (!headings.length) return '';
  const items = headings.map((h) => {
    return `<li class="toc-level-${h.level}"><a href="#${h.id}" data-toc="${h.id}">${escapeHtml(h.plain)}</a></li>`;
  }).join('');
  return `<div class="toc-inner"><div class="toc-title">本页内容</div><nav aria-label="本页目录"><ul class="toc-list">${items}</ul></nav><a class="toc-top" href="#top">回到顶部 ↑</a></div>`;
}

function pagerHtml(pages, index) {
  const prev = pages[index - 1];
  const next = pages[index + 1];
  if (!prev && !next) return '';
  const prevHtml = prev
    ? `<a class="pager-card pager-prev" href="${prev.url}"><span class="pager-dir">${icon('arrowLeft')} 上一篇</span><strong>${escapeHtml(prev.title)}</strong></a>`
    : '<span></span>';
  const nextHtml = next
    ? `<a class="pager-card pager-next" href="${next.url}"><span class="pager-dir">下一篇 ${icon('arrow')}</span><strong>${escapeHtml(next.title)}</strong></a>`
    : '<span></span>';
  return `<nav class="pager" aria-label="章节翻页">${prevHtml}${nextHtml}</nav>`;
}

function chapterCardsHtml(chapters) {
  const cards = chapters.filter((p) => !p.isFirst).map((p) => {
    const num = String(p.order).padStart(2, '0');
    return '<a class="chapter-card" href="' + p.url + '">' +
      '<div class="chapter-card-top"><span class="chapter-card-num">' + num + '</span><span>' + escapeHtml(p.part) + '</span>' +
      (p.level ? '<span class="chapter-card-level">' + escapeHtml(p.level) + '</span>' : '') + '</div>' +
      '<h3>' + escapeHtml(p.title) + '</h3>' +
      '<p>' + escapeHtml(p.summary) + '</p>' +
      '<span class="chapter-card-foot">阅读本章 ' + icon('arrow') + '</span></a>';
  }).join('');
  return '<div class="chapter-cards">' + cards + '</div>';
}

function splitSourceSpec(raw) {
  // "path/to/file.cpp:120-260, 300-355" → path + line-range suffix
  const text = String(raw).trim();
  const m = /^(.*?):(\d[\d,\s-]*)$/.exec(text);
  if (!m) return { path: text, lines: '' };
  return { path: m[1], lines: m[2].replace(/\s+/g, ' ') };
}

function sourcesHtml(page) {
  if (!page.sources.length) return '';
  const items = page.sources.map((s) => {
    const spec = splitSourceSpec(s);
    const lines = spec.lines ? `<span class="line-ref">:${escapeHtml(spec.lines)}</span>` : '';
    return `<li><code class="path-ref">${escapeHtml(spec.path)}${lines}</code></li>`;
  }).join('');
  const label = page.kind === 'section' ? '本页源码坐标' : '本章源码坐标';
  return `<section class="source-coords" aria-label="${label}">
    <div class="source-coords-head"><span class="source-coords-kicker">SOURCE MAP</span><h2>${label}</h2><span class="source-coords-note">路径:起-止 · 当前源码快照</span></div>
    <ul class="source-list">${items}</ul>
  </section>`;
}

function headHtml(page) {
  const title = page.isFirst ? `${SITE.title} · ${SITE.tagline}` : (page.chapter ? `${page.title} · ${page.chapterTitle} · ${SITE.title}` : `${page.title} · ${SITE.title}`);
  const desc = page.summary || SITE.tagline;
  return `<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(desc)}">
  <meta name="color-scheme" content="dark light">
  <link rel="icon" href="assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/style.css">
  <script>
    (function () {
      try {
        var q = new URLSearchParams(location.search).get('theme');
        if (q === 'dark' || q === 'light') localStorage.setItem('se-theme', q);
        var saved = localStorage.getItem('se-theme');
        var theme = saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
        document.documentElement.dataset.theme = theme;
      } catch (e) { document.documentElement.dataset.theme = 'dark'; }
    })();
  </script>
</head>`;
}

function searchModalHtml() {
  return `<div class="search-modal" id="search-modal" hidden>
  <div class="search-backdrop" data-close-search></div>
  <div class="search-panel" role="dialog" aria-modal="true" aria-label="搜索文档">
    <div class="search-field">
      ${icon('search')}
      <input id="search-input" type="search" placeholder="搜索功能、源码文件或概念…" autocomplete="off" spellcheck="false">
      <kbd>Esc</kbd>
    </div>
    <div class="search-meta" id="search-meta">输入关键词开始搜索</div>
    <div class="search-results" id="search-results"></div>
    <div class="search-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>↵</kbd> 打开</span><span class="search-foot-note">索引自本站全部教程页面</span></div>
  </div>
</div>`;
}

function summaryIsLead(page) {
  if (!page.body || !page.summary) return false;
  const norm = (s) => stripMarkdown(String(s)).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const plain = norm(page.body);
  const summary = norm(page.summary.replace(/…$/, ''));
  if (summary.length < 12) return false;
  return plain.startsWith(summary.slice(0, Math.min(summary.length, 90)));
}

function legacyAnchorScript(page) {
  if (page.kind !== 'chapter' || !page.sections || !page.sections.length) return '';
  const map = {};
  for (const section of page.sections) map[section.slug] = section.url;
  const json = JSON.stringify(map).replace(/</g, '\\u003c');
  return '<script>(function(){var m=' + json + ';try{var h=decodeURIComponent(location.hash.slice(1));if(h&&Object.prototype.hasOwnProperty.call(m,h))location.replace(m[h]);}catch(e){}})();</script>';
}

function layoutHtml(page, chapters, pages, index, rendered, headings) {
  const hasToc = !page.isFirst && headings.length > 0;
  const pageClass = page.isFirst ? 'page page-home' : 'page';
  const bodyClass = hasToc ? 'has-toc' : 'no-toc';
  const sidebar = sidebarHtml(chapters, page);
  const pager = pagerHtml(pages, index);
  const isSection = !!page.chapter;
  const showSummary = page.summary && !(isSection && summaryIsLead(page));
  const meta = page.isFirst ? '' : (isSection
    ? `<div class="article-meta">
    <span class="meta-part">${escapeHtml(page.part)}</span>
    <span class="meta-dot"></span>
    <span>第 ${page.chapter.order} 章 · 小节 ${page.label}</span>
    <span class="meta-dot"></span>
    <span>约 ${page.minutes} 分钟</span>
  </div>`
    : `<div class="article-meta">
    <span class="meta-part">${escapeHtml(page.part)}</span>
    <span class="meta-dot"></span>
    <span>第 ${page.order} 章</span>
    <span class="meta-dot"></span>
    <span>约 ${page.minutes} 分钟</span>
    ${page.level ? '<span class="meta-level">' + escapeHtml(page.level) + '</span>' : ''}
    ${page.tags.map((t) => '<span class="meta-tag">' + escapeHtml(t) + '</span>').join('')}
  </div>`);
  const title = page.isFirst
    ? ''
    : (isSection
      ? `<header class="article-header">${crumbsHtml(page)}<h1>${escapeHtml(page.title)}</h1>${showSummary ? '<p class="article-summary">' + escapeHtml(page.summary) + '</p>' : ''}</header>`
      : `<header class="article-header"><div class="article-kicker"><span>${escapeHtml(page.part)}</span><span class="kicker-line"></span></div><h1>${escapeHtml(page.title)}</h1>${showSummary ? '<p class="article-summary">' + escapeHtml(page.summary) + '</p>' : ''}</header>`);
  const footerNote = `<div class="article-footer-note"><strong>读到这里，不妨对照源码。</strong><span>本教程的描述以仓库当前源码为准；当你修改了实现，请同时更新对应章节。旧的 README 与设计文档可能滞后，以源码和 <code>render_features.h</code> 为准。</span></div>`;

  return `<!doctype html>
<html lang="zh-CN" data-theme="dark">
${headHtml(page)}
<body class="${bodyClass} ${pageClass}">
<a class="skip-link" href="#main">跳到正文</a>
<div class="reading-progress" aria-hidden="true"><span id="reading-progress-bar"></span></div>
<header class="topbar" id="top">
  <div class="topbar-left">
    <button class="icon-btn menu-toggle" id="menu-toggle" type="button" aria-label="打开章节导航" aria-expanded="false" aria-controls="sidebar">${icon('menu')}</button>
    <a class="brand" href="index.html" aria-label="${SITE.title} 首页">
      ${brandMark()}
      <span class="brand-text"><span class="brand-name">SimpleEngine</span><span class="brand-sub">工程教程</span></span>
    </a>
    <span class="topbar-divider" aria-hidden="true"></span>
    <span class="topbar-context">${escapeHtml(page.isFirst ? SITE.tagline : page.part)}</span>
  </div>
  <div class="topbar-right">
    <span class="version-pill" title="教程内容与仓库源码同步整理">${SITE.version}</span>
    <button class="search-trigger" id="search-trigger" type="button" aria-label="搜索文档">
      ${icon('search')}<span class="search-trigger-label">搜索文档</span><kbd>Ctrl K</kbd>
    </button>
    <button class="icon-btn theme-toggle" id="theme-toggle" type="button" aria-label="切换明暗主题">
      <span class="theme-icon theme-icon-sun">${icon('sun')}</span>
      <span class="theme-icon theme-icon-moon">${icon('moon')}</span>
    </button>
  </div>
</header>

<div class="page-shell">
  <aside class="sidebar" id="sidebar" aria-label="章节导航">
    <div class="sidebar-head">
      <span class="sidebar-eyebrow">TUTORIAL INDEX</span>
      <span class="sidebar-count">${chapters.length} 章 · ${chapters.reduce((n, c) => n + c.sections.length, 0)} 小节</span>
    </div>
    <nav class="sidebar-nav">
      ${sidebar}
    </nav>
    <div class="sidebar-foot">
      <div class="sidebar-foot-mark">SE</div>
      <div><strong>从源码倒推原理</strong><span>不重复官方教程的 Hello Triangle，只补工程里真实发生的部分。</span></div>
    </div>
  </aside>
  <div class="sidebar-backdrop" id="sidebar-backdrop"></div>

  <main class="content" id="main">
    <article class="article ${page.isFirst ? 'article-home' : ''}">
      ${meta}
      ${title}
      ${rendered}
      ${sourcesHtml(page)}
      ${pager}
      ${footerNote}
    </article>
    <footer class="site-footer">
      <span>SimpleEngine 工程教程 · ${SITE.version}</span>
      <span>与仓库一起演进 · <a href="index.html">返回导览</a></span>
    </footer>
  </main>

  ${hasToc ? '<aside class="toc" id="toc" aria-label="本页目录">' + tocHtml(headings) + '</aside>' : ''}
</div>

${searchModalHtml()}
<script src="assets/search-index.js"></script>
<script src="assets/site.js"></script>
<script src="assets/labs.js"></script>
${legacyAnchorScript(page)}
</body>
</html>`;
}

async function copyDirectory(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDirectory(s, d);
    else await fs.copyFile(s, d);
  }
}

async function main() {
  const pages = await loadPages();
  const chapters = pages.filter((p) => p.kind === 'chapter');
  const first = pages.find((p) => p.isFirst) || pages[0];
  const fileMap = new Map();
  for (const page of pages) {
    fileMap.set(page.file, page.url);
    if (page.kind === 'chapter' && page.file !== page.slug + '.md') fileMap.set(page.slug + '.md', page.url);
  }
  fileMap.set('index.md', 'index.html');

  await fs.rm(OUT_DIR, { recursive: true, force: true });
  await fs.mkdir(OUT_DIR, { recursive: true });
  await copyDirectory(ASSETS_DIR, path.join(OUT_DIR, 'assets'));

  const searchIndex = [];
  let built = 0;
  const renderedPages = [];
  // Phase 1: render every page and collect headings before layout.
  for (let index = 0; index < pages.length; index++) {
    const page = pages[index];
    const headings = [];
    const usedIds = new Map();
    const registerHeading = (rawText, level) => {
      let id = slugify(rawText);
      if (usedIds.has(id)) {
        usedIds.set(id, usedIds.get(id) + 1);
        id += '-' + usedIds.get(id);
      } else {
        usedIds.set(id, 1);
      }
      if (level <= 3) {
        headings.push({ id, level, plain: stripMarkdown(rawText).replace(/\*\*/g, '').replace(/\*/g, '') });
      }
      return id;
    };
    let rendered = renderMarkdown(page.body, { fileMap, registerHeading });
    rendered = rendered.replace('<!-- chapter-cards -->', chapterCardsHtml(chapters));
    if (page.kind === 'chapter') {
      const sectionsHtml = chapterSectionsHtml(page);
      if (rendered.includes('<!-- chapter-sections -->')) rendered = rendered.replace('<!-- chapter-sections -->', sectionsHtml);
      else if (sectionsHtml) rendered += sectionsHtml;
    }
    page.headings = headings;
    renderedPages.push({ page, rendered, headings });
    searchIndex.push({
      title: page.title,
      url: page.url,
      part: page.part,
      order: page.chapter ? page.chapter.order : page.order,
      label: page.chapter ? page.label : ('第 ' + String(page.order).padStart(2, '0') + ' 章'),
      kind: page.kind,
      chapterTitle: page.chapter ? page.chapter.title : '',
      sort: page.chapter ? page.chapter.order * 1000 + page.order : page.order * 1000,
      summary: page.summary,
      level: page.level,
      text: stripMarkdown(page.body).slice(0, 9000),
      headings: headings.map((h) => ({ text: h.plain, id: h.id })),
    });
  }
  // Phase 2: write pages with the completed chapter/section context.
  for (let index = 0; index < pages.length; index++) {
    const entry = renderedPages[index];
    const html = layoutHtml(entry.page, chapters, pages, index, entry.rendered, entry.headings);
    await fs.writeFile(path.join(OUT_DIR, entry.page.url), html, 'utf8');
    built++;
  }

  const firstHtml = await fs.readFile(path.join(OUT_DIR, first.url), 'utf8');
  if (first.url !== 'index.html') {
    await fs.writeFile(path.join(OUT_DIR, 'index.html'), firstHtml, 'utf8');
  }

  const searchJs = 'window.SE_SEARCH_INDEX = ' + JSON.stringify(searchIndex).replace(/</g, '\\u003c') + ';\n';
  await fs.writeFile(path.join(OUT_DIR, 'assets', 'search-index.js'), searchJs, 'utf8');

  // Hosting metadata: keep the artifact served as-is (no Jekyll) and avoid stale copies
  // on static hosts that understand _headers (Cloudflare Pages / Netlify).
  await fs.writeFile(path.join(OUT_DIR, '.nojekyll'), '', 'utf8');
  await fs.writeFile(path.join(OUT_DIR, '_headers'), '/*\n  Cache-Control: no-cache\n', 'utf8');

  // A tiny offline 404 / fallback page.
  await fs.writeFile(path.join(OUT_DIR, '404.html'), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>页面不存在 · SimpleEngine 工程教程</title><link rel="stylesheet" href="assets/style.css"><script>(function(){try{document.documentElement.dataset.theme=localStorage.getItem('se-theme')||'dark'}catch(e){document.documentElement.dataset.theme='dark'}})();</script></head><body class="no-toc"><main class="not-found"><span class="not-found-code">404</span><h1>这一页不在管线里</h1><p>链接可能写错了，或者章节文件被重命名了。</p><a class="btn btn-primary" href="index.html">回到导览</a></main></body></html>`, 'utf8');

  console.log(`Built ${built} pages into ${OUT_DIR} (${chapters.length} chapters, ${chapters.reduce((n, c) => n + c.sections.length, 0)} section pages)`);
  console.log(chapters.map((p) => `  ${p.isFirst ? 'index.html' : p.url}  ←  ${p.title} (${p.sections.length} 小节)`).join('\n'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
