(function () {
  'use strict';

  var root = document.documentElement;
  var body = document.body;

  // ── Theme ────────────────────────────────────────────────────────────
  var themeToggle = document.getElementById('theme-toggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', function () {
      var next = root.dataset.theme === 'light' ? 'dark' : 'light';
      root.dataset.theme = next;
      try { localStorage.setItem('se-theme', next); } catch (e) { /* private mode */ }
    });
  }

  // ── Mobile sidebar ───────────────────────────────────────────────────
  var menuToggle = document.getElementById('menu-toggle');
  var sidebar = document.getElementById('sidebar');
  var sidebarBackdrop = document.getElementById('sidebar-backdrop');
  function setSidebar(open) {
    if (!sidebar) return;
    body.classList.toggle('sidebar-open', open);
    if (menuToggle) menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (menuToggle) {
    menuToggle.addEventListener('click', function () {
      setSidebar(!body.classList.contains('sidebar-open'));
    });
  }
  if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', function () { setSidebar(false); });
  if (sidebar) {
    sidebar.addEventListener('click', function (event) {
      if (event.target.closest('a')) setSidebar(false);
    });
  }

  // ── Reading progress ─────────────────────────────────────────────────
  var progress = document.getElementById('reading-progress-bar');
  function updateProgress() {
    if (!progress) return;
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    progress.style.width = (ratio * 100).toFixed(2) + '%';
  }
  updateProgress();
  window.addEventListener('scroll', updateProgress, { passive: true });
  window.addEventListener('resize', updateProgress);

  // ── Copy code buttons ────────────────────────────────────────────────
  function fallbackCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(area);
    return ok;
  }
  document.addEventListener('click', function (event) {
    var btn = event.target.closest('.copy-btn');
    if (!btn) return;
    var block = btn.closest('.code-block');
    if (!block) return;
    var code = block.querySelector('pre code');
    if (!code) return;
    var text = code.innerText;
    var done = function (ok) {
      var old = btn.dataset.original || btn.textContent;
      btn.dataset.original = old;
      btn.textContent = ok ? '已复制' : '复制失败';
      btn.classList.toggle('copied', ok);
      window.setTimeout(function () {
        btn.textContent = old;
        btn.classList.remove('copied');
      }, 1600);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
    } else {
      done(fallbackCopy(text));
    }
  });

  // ── TOC scroll-spy ───────────────────────────────────────────────────
  var tocLinks = Array.prototype.slice.call(document.querySelectorAll('[data-toc]'));
  var tocTargets = [];
  if (tocLinks.length) {
    tocLinks.forEach(function (link) {
      var target = document.getElementById(link.dataset.toc);
      if (target) tocTargets.push({ link: link, target: target });
    });
    var spyTicking = false;
    function spy() {
      spyTicking = false;
      var cutoff = 110;
      var active = null;
      for (var i = 0; i < tocTargets.length; i++) {
        if (tocTargets[i].target.getBoundingClientRect().top <= cutoff) active = tocTargets[i];
        else break;
      }
      if (!active && tocTargets.length) active = tocTargets[0];
      tocLinks.forEach(function (link) {
        link.classList.toggle('active', !!active && link === active.link);
      });
    }
    window.addEventListener('scroll', function () {
      if (!spyTicking) {
        spyTicking = true;
        window.requestAnimationFrame(spy);
      }
    }, { passive: true });
    spy();
  }

  // ── Search ───────────────────────────────────────────────────────────
  var modal = document.getElementById('search-modal');
  var input = document.getElementById('search-input');
  var resultsBox = document.getElementById('search-results');
  var meta = document.getElementById('search-meta');
  var searchTrigger = document.getElementById('search-trigger');
  var index = Array.isArray(window.SE_SEARCH_INDEX) ? window.SE_SEARCH_INDEX : [];
  var activeResult = 0;
  var currentResults = [];
  var lastFocus = null;

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function escapeRegExp(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function tokenize(q) {
    return String(q).toLowerCase().trim().split(/\s+/).filter(function (t) { return t.length > 0; });
  }
  function markText(text, tokens) {
    if (!tokens.length) return escapeHtml(text);
    var re = new RegExp('(' + tokens.map(escapeRegExp).join('|') + ')', 'gi');
    var parts = String(text).split(re);
    return parts.map(function (part) {
      return tokens.some(function (t) { return part.toLowerCase() === t; }) ? '<mark>' + escapeHtml(part) + '</mark>' : escapeHtml(part);
    }).join('');
  }
  function findSnippet(entry, tokens) {
    var source = [entry.summary || '', entry.text || ''].join(' ');
    var lower = source.toLowerCase();
    var at = -1;
    for (var i = 0; i < tokens.length; i++) {
      var p = lower.indexOf(tokens[i]);
      if (p >= 0 && (at < 0 || p < at)) at = p;
    }
    if (at < 0) at = 0;
    var start = Math.max(0, at - 48);
    var end = Math.min(source.length, start + 190);
    var snippet = (start > 0 ? '…' : '') + source.slice(start, end) + (end < source.length ? '…' : '');
    return markText(snippet, tokens);
  }
  function resultMarkup(entry, tokens, isQuick) {
    var headingHits = [];
    if (!isQuick && entry.headings) {
      entry.headings.forEach(function (h) {
        var text = h.text.toLowerCase();
        var hit = tokens.some(function (t) { return text.indexOf(t) >= 0; });
        if (hit && headingHits.length < 2) headingHits.push(h.text);
      });
    }
    var headingLine = headingHits.length
      ? '<div class="search-heading-hit">相关标题：' + headingHits.map(escapeHtml).join(' · ') + '</div>'
      : '';
    return '<a class="search-result" href="' + entry.url + '" data-result>' +
      '<div class="search-result-top"><span class="search-part">' + escapeHtml(entry.part) + ' · ' + escapeHtml(entry.label || String(entry.order).padStart(2, '0')) + '</span>' +
      '<span class="search-title">' + markText(entry.title, tokens) + '</span></div>' +
      '<p class="search-snippet">' + (isQuick ? escapeHtml(entry.summary || '') : findSnippet(entry, tokens)) + '</p>' +
      headingLine + '</a>';
  }
  function render() {
    var tokens = tokenize(input.value);
    if (!tokens.length) {
      currentResults = index.filter(function (entry) { return entry.kind === 'chapter'; });
      if (!currentResults.length) currentResults = index.slice();
      resultsBox.innerHTML = currentResults.map(function (entry) { return resultMarkup(entry, [], true); }).join('');
      var chapterCount = index.filter(function (entry) { return entry.kind === 'chapter'; }).length;
      var sectionCount = index.filter(function (entry) { return entry.kind === 'section'; }).length;
      meta.textContent = '共 ' + chapterCount + ' 章 · ' + sectionCount + ' 个小节页面 · 输入关键词可定位';
      activeResult = -1;
      return;
    }
    var scored = [];
    index.forEach(function (entry) {
      var title = entry.title.toLowerCase();
      var summary = (entry.summary || '').toLowerCase();
      var part = (entry.part || '').toLowerCase();
      var headings = (entry.headings || []).map(function (h) { return h.text.toLowerCase(); }).join(' ');
      var text = (entry.text || '').toLowerCase();
      var haystack = title + ' ' + summary + ' ' + part + ' ' + headings + ' ' + text;
      var ok = tokens.every(function (t) { return haystack.indexOf(t) >= 0; });
      if (!ok) return;
      var score = 0;
      tokens.forEach(function (t) {
        if (title.indexOf(t) >= 0) score += 14;
        if (headings.indexOf(t) >= 0) score += 7;
        if (summary.indexOf(t) >= 0) score += 4;
        if (text.indexOf(t) >= 0) score += 1;
      });
      if (tokens.every(function (t) { return title.indexOf(t) >= 0; })) score += 20;
      scored.push({ entry: entry, score: score });
    });
    scored.sort(function (a, b) { return b.score - a.score || (a.entry.sort || 0) - (b.entry.sort || 0); });
    currentResults = scored.map(function (s) { return s.entry; });
    resultsBox.innerHTML = currentResults.length
      ? currentResults.map(function (entry) { return resultMarkup(entry, tokens, false); }).join('')
      : '<div class="search-empty">没有找到同时包含这些关键词的页面。<br>试试更短的关键词，例如 “SSAO”“材质”“Gizmo”。</div>';
    meta.textContent = currentResults.length
      ? '找到 ' + currentResults.length + ' 个相关页面'
      : '没有匹配结果';
    activeResult = currentResults.length ? 0 : -1;
    highlightActive();
  }
  function highlightActive() {
    var nodes = resultsBox.querySelectorAll('[data-result]');
    nodes.forEach(function (node, i) { node.classList.toggle('active', i === activeResult); });
    if (activeResult >= 0 && nodes[activeResult]) nodes[activeResult].scrollIntoView({ block: 'nearest' });
  }
  function openSearch() {
    if (!modal) return;
    lastFocus = document.activeElement;
    modal.hidden = false;
    body.style.overflow = 'hidden';
    input.focus();
    input.select();
    render();
  }
  function closeSearch() {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    body.style.overflow = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  if (searchTrigger) searchTrigger.addEventListener('click', openSearch);
  if (modal) {
    modal.addEventListener('click', function (event) {
      if (event.target.closest('[data-close-search]')) closeSearch();
    });
  }
  if (input) {
    input.addEventListener('input', render);
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { closeSearch(); return; }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (currentResults.length) { activeResult = (activeResult + 1) % currentResults.length; highlightActive(); }
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (currentResults.length) { activeResult = (activeResult - 1 + currentResults.length) % currentResults.length; highlightActive(); }
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (activeResult >= 0 && currentResults[activeResult]) window.location.href = currentResults[activeResult].url;
      }
    });
  }
  document.addEventListener('keydown', function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openSearch();
    } else if (event.key === 'Escape') {
      if (modal && !modal.hidden) closeSearch();
      else if (body.classList.contains('sidebar-open')) setSidebar(false);
    }
  });

  // Keep the search list clickable with the keyboard after results re-render.
  if (resultsBox) {
    resultsBox.addEventListener('mousemove', function (event) {
      var link = event.target.closest('[data-result]');
      if (!link) return;
      var nodes = Array.prototype.slice.call(resultsBox.querySelectorAll('[data-result]'));
      var i = nodes.indexOf(link);
      if (i >= 0 && i !== activeResult) { activeResult = i; highlightActive(); }
    });
  }
})();
