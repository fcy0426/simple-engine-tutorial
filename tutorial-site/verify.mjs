import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(ROOT, 'site');
const SHOTS = path.join(ROOT, '_shots');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pageUrl(file, query = '') {
  return pathToFileURL(path.join(SITE, file)).href + (query ? '?' + query : '');
}

async function waitForBrowser() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch('http://127.0.0.1:' + PORT + '/json/list');
      if (res.ok) return await res.json();
    } catch (e) { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('Chrome DevTools endpoint did not become ready');
}

async function main() {
  await fs.mkdir(SHOTS, { recursive: true });
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'se-tutorial-chrome-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--no-default-browser-check', '--remote-debugging-port=' + PORT,
    '--remote-allow-origins=*', '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: 'ignore' });

  const summary = { pages: [], errors: [], checks: {} };
  let ws;
  try {
    const targets = await waitForBrowser();
    const page = targets.find((t) => t.type === 'page');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', reject);
    });
    let nextId = 1;
    const pending = new Map();
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id) {
        const p = pending.get(msg.id);
        if (p) {
          pending.delete(msg.id);
          if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        }
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        summary.errors.push('exception: ' + (msg.params.exceptionDetails.text || 'unknown') + ' ' + (msg.params.exceptionDetails.exception?.description || ''));
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        summary.errors.push('console.error: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        summary.errors.push('log: ' + msg.params.entry.text);
      }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        if (pending.delete(id)) reject(new Error('CDP timeout: ' + method));
      }, 15000);
      pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      try { ws.send(JSON.stringify({ id, method, params })); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
    ws.addEventListener('close', () => {
      for (const [, p] of pending) p.reject(new Error('CDP connection closed'));
      pending.clear();
    });
    const evaluate = async (expression) => {
      const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (res.exceptionDetails) throw new Error('evaluate failed: ' + JSON.stringify(res.exceptionDetails.exception?.description || res.exceptionDetails.text));
      return res.result.value;
    };
    const viewport = async (width, height, mobile = false) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    };
    const goto = async (file, query = '', wait = 1000) => {
      await send('Page.navigate', { url: pageUrl(file, query) });
      await sleep(wait);
    };
    const screenshot = async (name) => {
      const res = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      await fs.writeFile(path.join(SHOTS, name), Buffer.from(res.data, 'base64'));
    };
    const scrollTo = async (selector, wait = 600) => {
      await evaluate('(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); const root = document.documentElement; const old = root.style.scrollBehavior; root.style.scrollBehavior = "auto"; el.scrollIntoView({block:"center"}); root.style.scrollBehavior = old; })()');
      await sleep(wait);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Log.enable');

    // ── Homepage, dark desktop ─────────────────────────────────────────
    await viewport(1440, 1050);
    await goto('index.html', 'theme=dark', 1400);
    summary.checks.homeTitle = await evaluate('document.title');
    summary.checks.homeNoOverflow = await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1');
    summary.checks.homeCards = await evaluate('document.querySelectorAll(".chapter-card").length');
    summary.checks.navSubGroups = await evaluate('document.querySelectorAll(".nav-sub").length');
    summary.checks.navSubLinks = await evaluate('document.querySelectorAll(".nav-sub-list a").length');
    summary.checks.sidebarCount = await evaluate('document.querySelector(".sidebar-count")?.textContent || ""');
    summary.checks.optionalCallouts = await evaluate('document.querySelectorAll(".callout-optional").length');
    await screenshot('verify-home-dark.png');
    await scrollTo('.chapter-cards');
    summary.checks.homeCardRows = await evaluate('document.querySelectorAll(".chapter-card").length');
    summary.checks.homeCardUnderline = await evaluate('getComputedStyle(document.querySelector(".chapter-card")).textDecorationLine');
    summary.checks.homePagerExists = await evaluate('document.querySelectorAll(".pager-card").length');
    await screenshot('verify-home-cards.png');

    // ── Search ─────────────────────────────────────────────────────────
    await evaluate('document.getElementById("search-trigger").click()');
    await sleep(200);
    await evaluate('(() => { const i = document.getElementById("search-input"); i.value = "SSAO"; i.dispatchEvent(new Event("input", {bubbles:true})); })()');
    await sleep(250);
    summary.checks.searchResults = await evaluate('document.querySelectorAll("#search-results .search-result").length');
    summary.checks.searchFirst = await evaluate('document.querySelector("#search-results .search-result .search-title")?.textContent || ""');
    summary.checks.searchMeta = await evaluate('document.getElementById("search-meta").textContent');
    await screenshot('verify-search.png');
    await evaluate('document.querySelector("[data-close-search]").click()');
    await sleep(150);

    // ── SSAO chapter + lab ────────────────────────────────────────────
    await goto('ssao-动手做调参观察清单.html', 'theme=dark', 1400);
    summary.checks.ssaoCodeBlocks = await evaluate('document.querySelectorAll(".code-block").length');
    await scrollTo('[data-lab="ssao"]');
    summary.checks.ssaoLabCanvas = await evaluate('(() => { const c = document.querySelector("[data-ssao-canvas]"); const r = c.getBoundingClientRect(); return {w: Math.round(r.width), h: Math.round(r.height), data: c.width > 0 && c.height > 0}; })()');
    summary.checks.ssaoReadout = await evaluate('document.querySelector("[data-ssao-readout]").innerText');
    await screenshot('verify-ssao-lab.png');
    await evaluate('(() => { const i = document.querySelector("[data-ssao-radius]"); i.value = "0.6"; i.dispatchEvent(new Event("input", {bubbles:true})); })()');
    await sleep(500);
    summary.checks.ssaoRadiusOut = await evaluate('document.querySelector("[data-ssao-radius-out]").textContent');
    summary.checks.ssaoReadoutAfter = await evaluate('document.querySelector("[data-ssao-readout]").innerText');

    // ── Materials GGX lab ────────────────────────────────────────────
    await goto('materials.html', 'theme=dark', 900);
    summary.checks.materialSourceRanges = await evaluate('document.querySelectorAll(".source-list .line-ref").length');
    summary.checks.materialSectionRows = await evaluate('document.querySelectorAll(".chapter-sections .section-row").length');
    await goto('materials-shader-侧数值如何变成颜色.html', 'theme=dark', 1300);
    summary.checks.materialsTocLinks = await evaluate('document.querySelectorAll(".toc-list a").length');
    summary.checks.sectionCrumbs = await evaluate('document.querySelector(".article-crumbs")?.innerText || ""');
    await scrollTo('[data-lab="ggx"]');
    summary.checks.ggxCanvas = await evaluate('(() => { const c = document.querySelector("[data-ggx-canvas]"); const r = c.getBoundingClientRect(); return {w: Math.round(r.width), h: Math.round(r.height)}; })()');
    await screenshot('verify-ggx-lab.png');
    await evaluate('(() => { const i = document.querySelector("[data-ggx-input]"); i.value = "0.9"; i.dispatchEvent(new Event("input", {bubbles:true})); })()');
    await sleep(250);
    summary.checks.ggxReadout = await evaluate('document.querySelector("[data-ggx-readout]").innerText');
    summary.checks.ggxOut = await evaluate('document.querySelector("[data-ggx-out]").textContent');

    // ── UI input lab ──────────────────────────────────────────────────
    await goto('ui-input-一张谁拿了鼠标的决策图.html', 'theme=dark', 1300);
    await scrollTo('[data-lab="route"]');
    summary.checks.routeInitial = await evaluate('document.querySelector("[data-route-verdict]").innerText');
    await evaluate('(() => { const m = document.querySelector("[data-route-mode=key]"); m.click(); const t = document.querySelector("[data-route=text]"); t.checked = true; t.dispatchEvent(new Event("change", {bubbles:true})); })()');
    await sleep(200);
    summary.checks.routeTextKey = await evaluate('document.querySelector("[data-route-verdict]").innerText');
    await screenshot('verify-route-lab.png');

    // ── Guide and OMM quick checks ────────────────────────────────────
    await goto('extension-guide.html', 'theme=dark', 900);
    summary.checks.guideNoOverflow = await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1');
    await goto('omm.html', 'theme=dark', 900);
    summary.checks.ommCallouts = await evaluate('document.querySelectorAll(".callout").length');

    // ── Mobile homepage ───────────────────────────────────────────────
    await viewport(390, 844, true);
    await goto('index.html', 'theme=dark', 1300);
    summary.checks.mobileNoOverflow = await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1');
    summary.checks.mobileMenuVisible = await evaluate('getComputedStyle(document.getElementById("menu-toggle")).display !== "none"');
    await screenshot('verify-mobile-home.png');
    await evaluate('document.getElementById("menu-toggle").click()');
    await sleep(300);
    summary.checks.mobileSidebarOpen = await evaluate('document.body.classList.contains("sidebar-open")');
    await screenshot('verify-mobile-sidebar.png');

    // ── Light theme desktop ──────────────────────────────────────────
    await viewport(1440, 1050);
    await goto('index.html', 'theme=light', 1300);
    summary.checks.lightTheme = await evaluate('document.documentElement.dataset.theme');
    await screenshot('verify-home-light.png');

    // ── Every page: title, h1, toc, overflow, JS errors ────────────────
    await viewport(1440, 1050);
    const allPages = (await fs.readdir(SITE)).filter((f) => f.endsWith('.html') && f !== '404.html');
    const pageChecks = [];
    for (const file of allPages) {
      await goto(file, 'theme=dark', 280);
      const info = await evaluate('({title: document.title, h1: document.querySelectorAll("h1").length, toc: document.querySelectorAll(".toc-list a").length, overflow: document.documentElement.scrollWidth - window.innerWidth})');
      pageChecks.push({ file, ...info });
    }
    summary.pages = pageChecks;
    summary.checks.pagesWithH1 = pageChecks.filter((p) => p.h1 >= 1).length;
    summary.checks.pagesWithOverflow = pageChecks.filter((p) => p.overflow > 1).map((p) => p.file);
    summary.checks.pagesCount = pageChecks.length;
  } finally {
    if (ws) { try { ws.close(); } catch (e) { /* ignore */ } }
    chrome.kill();
    await sleep(400);
    try { await fs.rm(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => { console.error(err); process.exit(1); });
