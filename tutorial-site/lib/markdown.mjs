import { highlight, escapeHtml } from './highlight.mjs';

const CALLOUTS = {
  NOTE:      { cls: 'note',      label: '说明',    icon: 'i' },
  INFO:      { cls: 'info',      label: '信息',    icon: 'i' },
  TIP:       { cls: 'tip',       label: '实践',    icon: '+' },
  IMPORTANT: { cls: 'important', label: '重要',    icon: '!' },
  WARNING:   { cls: 'warning',   label: '注意',    icon: '!' },
  DANGER:    { cls: 'danger',    label: '陷阱',    icon: '×' },
  WHY:       { cls: 'why',       label: '为什么这样设计', icon: '?' },
  SOURCE:    { cls: 'source',    label: '源码坐标', icon: '#' },
  OFFICIAL:  { cls: 'official',  label: '对照官方教程', icon: '↗' },
  OPTIONAL:  { cls: 'optional',  label: '可选扩展', icon: '◇' },
  LAB:       { cls: 'lab',       label: '互动实验', icon: '◉' },
  COMPARE:   { cls: 'compare',   label: '同一效果的其它做法（本引擎未采用）', icon: '⇄' },
  FUTURE:    { cls: 'future',    label: '未来展望', icon: '→' },
};

const PATH_PREFIX = /^(?:src|shaders|Courses|docs|Assets|vendor|tools|CMakeLists\.txt|CMakePresets\.json|main\.cpp)/;

export function slugify(text) {
  const plain = String(text)
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/<[^>]+>/g, '');
  return plain
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'section';
}

function trimBlankLines(lines) {
  let a = 0;
  let b = lines.length;
  while (a < b && lines[a].trim() === '') a++;
  while (b > a && lines[b - 1].trim() === '') b--;
  return lines.slice(a, b);
}

function parseFenceInfo(info) {
  const text = String(info || '').trim();
  const m = text.match(/^(\S*)(?:\s+title="([^"]*)")?/);
  const lang = (m && m[1]) || '';
  const title = (m && m[2]) || '';
  return { lang, title };
}

function resolveHref(raw, ctx) {
  let href = raw.trim();
  if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1);
  if (href.startsWith('#')) return href;
  if (/^(?:https?:|mailto:|tel:)/i.test(href)) return href;
  const hashIndex = href.indexOf('#');
  const queryIndex = href.indexOf('?');
  let cut = href.length;
  if (hashIndex >= 0) cut = Math.min(cut, hashIndex);
  if (queryIndex >= 0) cut = Math.min(cut, queryIndex);
  const pathPart = href.slice(0, cut);
  const suffix = href.slice(cut);
  let resolved = pathPart;
  if (/\.md$/i.test(pathPart)) {
    const base = pathPart.replace(/^\.\//, '');
    const mapped = ctx.fileMap && ctx.fileMap.get(base);
    if (mapped) resolved = mapped;
    else resolved = base.replace(/\.md$/i, '.html');
  }
  return resolved + suffix;
}

function renderInline(text, ctx) {
  const codeTokens = [];
  let out = String(text);

  // Inline code first, so nothing inside it is treated as emphasis or a link.
  out = out.replace(/(`+)([^`]*?)\1/g, (_, ticks, code) => {
    const index = codeTokens.length;
    const isPath = PATH_PREFIX.test(code.trim());
    const cls = isPath ? ' class="path-ref"' : '';
    codeTokens.push('<code' + cls + '>' + escapeHtml(code) + '</code>');
    return '\u0000C' + index + '\u0000';
  });

  out = escapeHtml(out);

  // Images and links. Titles are supported in the form [x](url "title").
  const linkRe = /(!?)\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g;
  out = out.replace(linkRe, (whole, bang, label, rawHref, title) => {
    const href = resolveHref(rawHref, ctx);
    const external = /^https?:/i.test(href);
    const titleAttr = title ? ' title="' + title + '"' : '';
    if (bang) {
      return '<img src="' + href + '" alt="' + label + '" loading="lazy"' + titleAttr + '>';
    }
    const target = external ? ' target="_blank" rel="noopener noreferrer"' : '';
    return '<a href="' + href + '"' + titleAttr + target + '>' + label + '</a>';
  });

  // Bold before italic so ** survives the single-* pass.
  out = out.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+?)~~/g, '<del>$1</del>');

  // Restore inline code. Its contents are already escaped.
  out = out.replace(/\u0000C(\d+)\u0000/g, (_, i) => codeTokens[Number(i)] || '');
  return out;
}

function isBlockStart(lines, i) {
  if (i >= lines.length) return true;
  const line = lines[i];
  if (line.trim() === '') return true;
  if (/^#{1,6}\s+/.test(line)) return true;
  if (/^\s*```/.test(line)) return true;
  if (/^\s*>\s?/.test(line)) return true;
  if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) return true;
  if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) return true;
  if (line.trim() === '<!-- raw -->') return true;
  if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) return true;
  return false;
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let current = '';
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '`') inCode = !inCode;
    if (ch === '\\' && i + 1 < s.length) {
      current += s[i] + s[i + 1];
      i++;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseAlignments(separatorLine) {
  return splitTableRow(separatorLine).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

function parseListLine(line) {
  const m = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
  if (!m) return null;
  return {
    indent: m[1].replace(/\t/g, '  ').length,
    ordered: /^\d/.test(m[2]),
    text: m[3],
  };
}

function renderList(blockLines, ctx) {
  const root = { indent: Math.min(...blockLines.map((l) => {
    const p = parseListLine(l.line);
    return p ? p.indent : 999;
  })), ordered: false, items: [], parent: null };
  const stack = [root];
  for (const entry of blockLines) {
    const parsed = parseListLine(entry.line);
    if (!parsed) {
      const top = stack[stack.length - 1];
      if (top.items.length > 0) {
        top.items[top.items.length - 1].extra.push(entry.line.trim());
      }
      continue;
    }
    while (stack.length > 1 && parsed.indent < stack[stack.length - 1].indent) stack.pop();
    let container = stack[stack.length - 1];
    if (parsed.indent > container.indent) {
      const parentItem = container.items[container.items.length - 1];
      const child = { indent: parsed.indent, ordered: parsed.ordered, items: [], parent: parentItem };
      parentItem.children.push(child);
      stack.push(child);
      container = child;
    }
    if (container.items.length === 0) container.ordered = parsed.ordered;
    container.items.push({ text: parsed.text, extra: [], children: [] });
  }

  function renderContainer(container) {
    const tag = container.ordered ? 'ol' : 'ul';
    const lis = container.items.map((item) => {
      let text = item.text;
      let prefix = '';
      const task = text.match(/^\[([ xX])\]\s+(.*)$/);
      if (task) {
        prefix = '<span class="task-box' + (task[1].toLowerCase() === 'x' ? ' checked' : '') + '" aria-hidden="true"></span>';
        text = task[2];
      }
      let html = prefix + renderInline(text, ctx);
      for (const extra of item.extra) html += '<br>' + renderInline(extra, ctx);
      for (const child of item.children) html += renderContainer(child);
      return '<li>' + html + '</li>';
    });
    return '<' + tag + '>' + lis.join('') + '</' + tag + '>';
  }
  return renderContainer(root);
}

function renderBlocks(lines, ctx) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === '') { i++; continue; }

    // Raw HTML escapes hatch. Everything between the markers is emitted untouched.
    if (line.trim() === '<!-- raw -->') {
      const body = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '<!-- /raw -->') {
        body.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(body.join('\n'));
      continue;
    }

    // Fenced code block.
    const fence = line.match(/^\s*(```|~~~)\s*(.*)$/);
    if (fence) {
      const marker = fence[1];
      const info = parseFenceInfo(fence[2]);
      const codeLines = [];
      i++;
      while (i < lines.length && !new RegExp('^\\s*' + marker + '\\s*$').test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const code = codeLines.join('\n');
      const highlighted = highlight(code, info.lang);
      const label = info.lang || 'text';
      const title = info.title ? ' data-title="' + escapeHtml(info.title) + '"' : '';
      out.push(
        '<figure class="code-block" data-lang="' + escapeHtml(label) + '"' + title + '>' +
        '<figcaption><span class="code-lang">' + escapeHtml(label) + '</span>' +
        (info.title ? '<span class="code-title">' + escapeHtml(info.title) + '</span>' : '') +
        '</figcaption><pre><code class="hl">' + highlighted + '</code></pre>' +
        '<button class="copy-btn" type="button" aria-label="复制代码">复制</button></figure>'
      );
      continue;
    }

    // Heading.
    const heading = line.match(/^(#{1,4})\s+(.*?)\s*#*$/);
    if (heading) {
      const level = Math.max(2, Math.min(4, heading[1].length)); // page title is h1
      const rawText = heading[2];
      const id = ctx.registerHeading ? ctx.registerHeading(rawText, level) : slugify(rawText);
      out.push('<h' + level + ' id="' + id + '"><a class="heading-anchor" href="#' + id + '" aria-hidden="true">#</a>' + renderInline(rawText, ctx) + '</h' + level + '>');
      i++;
      continue;
    }

    // Horizontal rule.
    if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }

    // Blockquote / callout.
    if (/^\s*>/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && (/^\s*>/.test(lines[i]) || (lines[i].trim() === '' && i + 1 < lines.length && /^\s*>/.test(lines[i + 1])))) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const marker = quoteLines[0].match(/^\[!([A-Z]+)\]\s*(.*)$/);
      if (marker) {
        const type = marker[1];
        const conf = CALLOUTS[type] || CALLOUTS.NOTE;
        const title = marker[2].trim() || conf.label;
        const bodyLines = quoteLines.slice(1);
        const bodyHtml = renderBlocks(bodyLines, ctx);
        out.push(
          '<aside class="callout callout-' + conf.cls + '" role="note">' +
          '<div class="callout-icon" aria-hidden="true">' + conf.icon + '</div>' +
          '<div class="callout-main"><div class="callout-title">' + renderInline(title, ctx) + '</div>' +
          '<div class="callout-body">' + bodyHtml + '</div></div></aside>'
        );
      } else {
        out.push('<blockquote>' + renderBlocks(quoteLines, ctx) + '</blockquote>');
      }
      continue;
    }

    // Table.
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const headers = splitTableRow(line);
      const aligns = parseAlignments(lines[i + 1]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const ths = headers.map((h, idx) => '<th' + (aligns[idx] ? ' style="text-align:' + aligns[idx] + '"' : '') + '>' + renderInline(h, ctx) + '</th>').join('');
      const trs = rows.map((cells) => {
        const tds = headers.map((_, idx) => {
          const align = aligns[idx] ? ' style="text-align:' + aligns[idx] + '"' : '';
          return '<td' + align + '>' + renderInline(cells[idx] || '', ctx) + '</td>';
        }).join('');
        return '<tr>' + tds + '</tr>';
      }).join('');
      out.push('<div class="table-wrap"><table><thead><tr>' + ths + '</tr></thead><tbody>' + trs + '</tbody></table></div>');
      continue;
    }

    // List.
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) {
      const listLines = [];
      let pendingBlanks = [];
      while (i < lines.length) {
        const current = lines[i];
        if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(current) || /^\s{2,}\S/.test(current)) {
          if (pendingBlanks.length) { listLines.push(...pendingBlanks.map((b) => ({ line: b }))); pendingBlanks = []; }
          listLines.push({ line: current });
          i++;
          continue;
        }
        if (current.trim() === '') {
          let j = i + 1;
          while (j < lines.length && lines[j].trim() === '') j++;
          if (j < lines.length && (/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[j]) || /^\s{2,}\S/.test(lines[j]))) {
            pendingBlanks.push(current);
            i++;
            continue;
          }
        }
        break;
      }
      out.push(renderList(listLines, ctx));
      continue;
    }

    // Paragraph.
    const paraLines = [];
    while (i < lines.length && lines[i].trim() !== '' && !isBlockStart(lines, i)) {
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length === 0) {
      // Defensive: consume one line so a pathological input cannot loop forever.
      paraLines.push(lines[i].trim());
      i++;
    }
    out.push('<p>' + renderInline(paraLines.join(' '), ctx) + '</p>');
  }
  return out.join('\n');
}

export function renderMarkdown(markdown, options = {}) {
  const ctx = {
    fileMap: options.fileMap || new Map(),
    registerHeading: options.registerHeading || null,
  };
  return renderBlocks(String(markdown).replace(/\r\n/g, '\n').split('\n'), ctx);
}

export function stripMarkdown(markdown) {
  return String(markdown)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<!-- raw -->[\s\S]*?<!-- \/raw -->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*`_~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
